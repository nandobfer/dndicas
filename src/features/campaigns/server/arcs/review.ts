import { randomUUID } from "node:crypto"
import { DomainError } from "@/lib/api/route"
import { durationText, storyDate } from "../../arcs/calendar"
import { decidedEvents, elapsed } from "../../arcs/clocks"
import { conflictOf, outcomeOf } from "../../arcs/propose"
import type { ArcOutcomeInput, ArcStepInput, ManualMoveInput, ReviewInput } from "../../arcs/schema"
import type { Proposal, StoryMove } from "../../arcs/types"
import { JOURNAL_LIMITS } from "../../journal/constants"
import { journalEntryInputSchema } from "../../journal/schema"
import { storyMoves, timeSpans, type StoryMoveDoc } from "../../models/arcs"
import { JournalEntries } from "../../models/journal"
import { factsChanged } from "../facts-changed"
import { createEntryIn, entryCreated } from "../journal/entries"
import type { Master } from "../materials/access"
import { putPlayTime } from "./calendar"
import { loadStory, openProposals, type Story } from "./source"
import { arcConflict, arcGone, writeStory, type Writing } from "./write"

/**
 * As decisões do mestre (DND-141). A proposta é refeita dentro da transação: o que mudou desde que ele a viu é recusado, e uma já decidida
 * não existe mais. Movimento, marco e entrada do diário entram juntos ou não entram.
 */
type Done = (() => Promise<unknown>)[]
const gone = () => new DomainError(409, "Esta proposta mudou ou já foi decidida. Confira como está agora.", "PROPOSAL_GONE")

const blank = (viewer: Writing["viewer"], over: Pick<StoryMove, "key" | "source" | "at"> & Partial<StoryMoveDoc>): StoryMoveDoc => ({
    _id: randomUUID(), campaignId: viewer.campaignId, verdict: "accepted", clockId: null, arcId: null, stepId: null, triggerId: null, unit: null, factId: null, delta: 0, until: null, note: "", entryId: null, outcome: null, createdAt: Date.now(), active: true, updatedBy: viewer.userId, ...over,
})
/** Uma decisão por chave: a adiada que voltou dá lugar à nova. */
async function decide({ viewer, session }: Writing, move: StoryMoveDoc): Promise<StoryMoveDoc> {
    await storyMoves().updateMany({ campaignId: viewer.campaignId, key: move.key, active: true }, { $set: { active: false } }, { session })
    await storyMoves().insertOne(move, { session })
    return move
}

/** A entrada nasce "Só mestre" e já aconteceu, com a data da história. */
async function writeEntry({ viewer, session }: Writing, story: Story, operation: string, at: number, { title, body }: { title: string; body: string }, done: Done): Promise<string> {
    const last = await JournalEntries.findOne({ campaignId: viewer.campaignId, deletedAt: null, "draft.timeline": { $ne: null } }).sort({ "draft.timeline.order": -1 }).select({ "draft.timeline": 1 }).session(session).lean<{ draft: { timeline: { order: number } } }>()
    const label = storyDate(story.time.calendar, at).slice(0, JOURNAL_LIMITS.timelineLabel)
    const input = journalEntryInputSchema.parse({ kind: "event", title, body, happened: true, timeline: { order: Math.min(1_000_000, (last?.draft.timeline.order ?? 0) + 1), label }, visibility: { mode: "master", memberIds: [] } })
    const { id } = await createEntryIn(viewer, session, operation, input)
    done.push(() => entryCreated(viewer, id), () => factsChanged(viewer.campaignId, viewer.ownerId))
    return id
}

const stepOf = (story: Story, arcId: string | null, stepId: string) => story.plan.content.arcs.find((arc) => arc.id === arcId)?.steps?.find((step) => step.id === stepId)
async function reachStep(writing: Writing, story: Story, arcId: string | null, stepId: string, factId: string | null, at: number, parent?: string) {
    if (!stepOf(story, arcId, stepId)) throw arcGone("Este marco")
    if (!factId) throw new DomainError(400, "Um marco só é alcançado com algo que aconteceu. Escreva a entrada do diário ou escolha uma.", "STEP_NEEDS_FACT")
    await decide(writing, blank(writing.viewer, { key: `step:${arcId}:${stepId}`, source: "step", arcId, stepId, factId, at, ...(parent ? { parent } : {}) }))
}

type Edit = Partial<Pick<Extract<ReviewInput, { action: "edit" }>, "delta" | "hours" | "note" | "entry" | "stepId">>
async function accept(writing: Writing, story: Story, proposal: Proposal, operation: string, edit: Edit, done: Done) {
    const { viewer, session, seq } = writing
    const { key, source, clockId, arcId, triggerId, unit, factId, at } = proposal
    const base = { key, source, clockId, arcId, triggerId, unit, factId, at, note: edit.note ?? "" }
    if (proposal.kind === "time") {
        const hours = edit.hours ?? proposal.hours
        if (hours === null) throw new DomainError(400, "Informe quanto tempo passou.", "TIME_NEEDED")
        const span = await putPlayTime(viewer.campaignId, proposal.playId!, randomUUID(), seq, hours, edit.hours ? "exact" : proposal.certainty === "unknown" ? "approximate" : proposal.certainty, session)
        await decide(writing, blank(viewer, { ...base, span }))
        return
    }
    const entryId = edit.entry ? await writeEntry(writing, story, operation, at, edit.entry, done) : null
    if (proposal.kind === "revert") await storyMoves().updateOne({ _id: proposal.moveId!, campaignId: viewer.campaignId }, { $set: { active: false } }, { session })
    const reading = source === "fact" ? story.readings.triggers.find((row) => row.clockId === clockId && row.triggerId === triggerId && row.factId === factId) : undefined
    const move = await decide(writing, blank(viewer, { ...base, ...(reading ? { read: { fact: reading.stamp, trigger: reading.trigger } } : {}), entryId, delta: proposal.kind === "revert" ? proposal.delta : (edit.delta ?? proposal.delta) }))
    if (edit.stepId) await reachStep(writing, story, arcId, edit.stepId, entryId ?? factId, at, move._id)
}

async function undo(writing: Writing, moveId: string) {
    const { viewer: { campaignId }, session } = writing
    const move = await storyMoves().findOne({ _id: moveId, campaignId, active: true }, { session })
    if (!move) throw arcConflict()
    if (move.source === "revert" && move.verdict === "accepted") {
        // Volta o movimento que a correção tirou, se nada tomou o lugar dele.
        const target = await storyMoves().findOne({ _id: move.key.slice("revert:".length), campaignId }, { session })
        if (!target || (await storyMoves().findOne({ campaignId, key: target.key, active: true }, { session, projection: { _id: 1 } }))) throw arcConflict()
        await storyMoves().updateOne({ _id: target._id }, { $set: { active: true } }, { session })
    }
    if (move.span) {
        const { id, revision, was } = move.span
        const held = { _id: id, campaignId, revision }
        const back = was ? await timeSpans().updateOne(held, { $set: { ...was, updatedAt: Date.now() }, $inc: { revision: 1 } }, { session }) : await timeSpans().deleteOne(held, { session })
        if (!("deletedCount" in back ? back.deletedCount : back.matchedCount)) throw new DomainError(409, "O tempo desta sessão mudou depois desta decisão. Corrija-o no calendário.", "REVISION_CONFLICT")
    }
    await storyMoves().updateMany({ campaignId, active: true, $or: [{ _id: moveId }, { parent: moveId }] }, { $set: { active: false } }, { session })
}

export async function review(master: Master, operation: string, input: ReviewInput) {
    await writeStory(master, operation, { action: `revisao-${input.action}`, ...(input.action === "undo" ? { id: input.moveId } : {}) }, async (writing) => {
        if (input.action === "undo") return void (await undo(writing, input.moveId))
        const story = await loadStory(master.campaignId, writing.session)
        const open = new Map(openProposals(story).map((row) => [row.key, row]))
        const find = ({ key, version }: { key: string; version: string }) => {
            const row = open.get(key)
            if (row?.version !== version) throw gone()
            return row
        }
        const done: Done = []
        if (input.action === "accept") {
            const chosen = [...new Map(input.proposals.map((row) => [row.key, row])).values()].map(find)
            const conflict = conflictOf(chosen)
            if (conflict) throw new DomainError(409, conflict, "PROPOSALS_CONFLICT")
            for (const [index, proposal] of chosen.entries()) {
                const clock = proposal.kind === "revert" && story.clocks.find((row) => row.id === proposal.clockId)
                // Várias correções juntas: o histórico guarda o que cada uma tirou de fato.
                const until = (count: number) => (clock ? outcomeOf(clock, decidedEvents(clock, story.moves), chosen.slice(0, count).filter((row) => row.clockId === clock.id)).to : 0)
                await accept(writing, story, clock ? { ...proposal, delta: until(index + 1) - until(index) } : proposal, operation, {}, done)
            }
        } else if (input.action === "edit") {
            await accept(writing, story, find(input), operation, input, done)
        } else {
            const { key, source, clockId, arcId, triggerId, unit, factId, delta, at } = find(input)
            const until = input.action === "postpone" ? elapsed(story.spans) + input.hours : null
            await decide(writing, blank(writing.viewer, { key, source, clockId, arcId, triggerId, unit, factId, delta, at, until, verdict: input.action === "postpone" ? "postponed" : "dismissed", note: until === null ? "" : `Adiada por ${durationText(until - elapsed(story.spans))}.` }))
        }
        return done
    })
}

/** O mestre move um relógio por algo que o sistema não viu. */
export async function moveByHand(master: Master, operation: string, { clockId, delta, note, factId, entry }: ManualMoveInput) {
    await writeStory(master, operation, { action: "mover-relogio", id: clockId }, async (writing) => {
        const story = await loadStory(master.campaignId, writing.session)
        const clock = story.clocks.find((row) => row.id === clockId)
        if (!clock) throw arcGone("Este relógio")
        if (factId && !story.facts.has(factId)) throw arcGone("Este acontecimento")
        const done: Done = []
        const at = elapsed(story.spans)
        const entryId = entry ? await writeEntry(writing, story, operation, at, entry, done) : null
        await decide(writing, blank(writing.viewer, { key: `manual:${operation}`, source: "manual", clockId, arcId: clock.arcId, factId, delta, note, entryId, at }))
        return done
    })
}

/** Marca ou desmarca um marco. Ele só conta enquanto o fato estiver confirmado no diário. */
export async function markStep(master: Master, operation: string, { arcId, stepId, reached, factId }: ArcStepInput) {
    await writeStory(master, operation, { action: reached ? "marcar-marco" : "desmarcar-marco", id: stepId }, async (writing) => {
        const { viewer: { campaignId }, session } = writing
        if (!reached) return void (await storyMoves().updateMany({ campaignId, key: `step:${arcId}:${stepId}`, active: true }, { $set: { active: false } }, { session }))
        const story = await loadStory(campaignId, session)
        if (factId && !story.facts.has(factId)) throw new DomainError(400, "Só uma entrada marcada como “Já aconteceu na história” comprova um marco.", "INVALID_REFERENCE")
        await reachStep(writing, story, arcId, stepId, factId, elapsed(story.spans))
    })
}

/** Encerra o arco ou o reabre. O que os relógios dele andaram fica. */
export async function endArc(master: Master, operation: string, { arcId, outcome, note, entryId }: ArcOutcomeInput) {
    await writeStory(master, operation, { action: outcome ? "encerrar-arco" : "reabrir-arco", id: arcId }, async (writing) => {
        const { viewer, session } = writing
        const key = `arc:${arcId}`
        if (!outcome) return void (await storyMoves().updateMany({ campaignId: viewer.campaignId, key, active: true }, { $set: { active: false } }, { session }))
        const story = await loadStory(viewer.campaignId, session)
        if (!story.plan.content.arcs.some((arc) => arc.id === arcId)) throw arcGone("Este arco")
        if (entryId && !(await JournalEntries.exists({ _id: entryId, campaignId: viewer.campaignId, deletedAt: null }).session(session))) throw arcGone("Esta entrada do diário")
        await decide(writing, blank(viewer, { key, source: "arc", arcId, outcome, note, entryId, at: elapsed(story.spans) }))
    })
}
