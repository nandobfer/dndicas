import { randomUUID } from "node:crypto"
import { Types, type ClientSession, type HydratedDocument } from "mongoose"
import { textToSheetHtml } from "@/features/maddox/server/sheet-builder"
import { CampaignModel } from "../../models"
import { pregenDrafts, type PregenDraftDoc } from "../../models/pregen-drafts"
import { Pregens, type PregenAggregate } from "../../models/pregens"
import { combatGaps } from "../../pregens/combat-ready"
import { PREGEN_LIMITS as L, type PregenFailure, type PregenPart } from "../../pregens/constants"
import type { PregenConcept, PregenContext, PregenParts, PregenPartState } from "../../pregens/types"
import { nameKey } from "../../journal/aliases"
import { ownerTransaction } from "../journal/entries"
import { instance } from "../materials/uploads"
import { roomFor, settleBudget } from "../structure/capacity"
import { LostLease } from "../structure/job"
import { condenser, shorten } from "../structure/reading"
import { asks, commit, type BatchJob, type DraftJob, type PregenStage, type QueueJob } from "./job"
import { loadCheckSpells, strikesOf } from "./check"
import { readContext } from "./context"
import { currentConcept, sheetDigest } from "./digest"
import { readMarks, STORY_FIELDS, type StoredPregen } from "./marks"
import { conceptOutput, groupOutput, guideOutput, sheetOutput, storyOutput, swapOutput, type ConceptOutput, type GroupOutput } from "./outputs"
import {
    conceptInstructions,
    conceptPrompt,
    groupInstructions,
    groupPrompt,
    guideInstructions,
    guidePrompt,
    sheetInstructions,
    sheetPrompt,
    storyInstructions,
    storyPrompt,
    swapInstructions,
    swapPrompt,
    type PregenPick,
    type Retry,
} from "./prompts"
import { auditPregenDrafts } from "./realtime"
import { computeSheet, conceptOptions, settleSheet, sheetOptions, type Codes, type GoneRef } from "./sheet"

/** Etapas da criação (DND-170). Cada uma grava o que terminou junto com o próprio andamento, na mesma transação. */

/** Falha que repetir sozinho não resolve. */
export class PregenError extends Error {
    constructor(
        readonly code: PregenFailure,
        readonly problems: string[] = [],
    ) {
        super(code)
    }
}
const instructionsOf = (job: { settings: BatchJob["settings"] }) => job.settings.structurer.instructions

/** O contexto grande é resumido, nunca cortado: os textos curtos vão inteiros e os longos dividem o espaço que sobra. */
async function fitContext<K extends keyof PregenContext>(job: Pick<QueueJob<PregenDraftDoc>, "doc">, run: ReturnType<typeof asks>, stage: PregenStage, context: Pick<PregenContext, K>, fixed: readonly string[]): Promise<Pick<PregenContext, K>> {
    const budget = job.doc.budget!
    // Títulos e molduras dos blocos.
    const room = roomFor(budget, budget.total, ...fixed) - 2000
    const keys = (Object.keys(context) as K[]).sort((a, b) => context[a].length - context[b].length)
    const out = { ...context }
    let left = room
    for (const [i, key] of keys.entries()) {
        out[key] = await shorten({ budget, width: 2 }, condenser(run, stage), context[key], Math.floor(left / (keys.length - i)))
        left -= out[key].length
    }
    return out
}

/** A recusa volta à IA com o motivo, um número certo de vezes. Depois disso, é pendência. */
async function corrected<O, R>(ask: (retry: Retry) => Promise<O>, settle: (output: O) => Promise<{ value: R } | { problems: string[] }> | { value: R } | { problems: string[] }): Promise<R> {
    let retry: Retry = { problems: [] }
    for (let turn = 0; turn <= L.corrections; turn++) {
        const previous = await ask(retry)
        const settled = await settle(previous)
        if ("value" in settled) return settled.value
        retry = { problems: settled.problems, previous }
    }
    throw new PregenError("choices", [...retry.problems])
}

/* ------------------------------------------------------------------ grupo */

const countProblem = (count: number, came: number) => (came === count ? [] : [`Foram pedidos ${count} personagens e vieram ${came}.`])
function settleGroup({ members }: GroupOutput, count: number, codes: Codes): { value: PregenPick[] } | { problems: string[] } {
    const problems = countProblem(count, members.length)
    const value = members.map((row, i): PregenPick => {
        const pick = (code: string, prefix: string, label: string) => {
            const found = codes.find(code, prefix)
            if (!found) problems.push(`Personagem ${i + 1}: ${label} “${code}” não está na lista. Use um código ${prefix}.`)
            return found ?? { id: "", name: "" }
        }
        return { role: row.role, secret: row.secret, race: pick(row.race, "R", "raça"), class: pick(row.class, "C", "classe"), origin: pick(row.origin, "O", "origem") }
    })
    return problems.length ? { problems } : { value }
}
function settleConcepts({ members }: ConceptOutput, picks: readonly PregenPick[], taken: ReadonlySet<string>): { value: PregenConcept[] } | { problems: string[] } {
    const problems = countProblem(picks.length, members.length)
    const names = new Set(taken)
    for (const { name } of members) {
        if (names.has(nameKey(name))) problems.push(`O nome ${name} não está disponível. Use outro.`)
        names.add(nameKey(name))
    }
    return problems.length ? { problems } : { value: members.map((row, i) => ({ ...row, ...picks[i]! })) }
}

export const newPart = (state: PregenPartState["state"]): PregenPartState => ({ state, failure: null, round: 1, guidance: "" })

export async function runConcept(job: BatchJob) {
    const { doc } = job
    if (!doc.context) await commit(job, { context: await readContext(doc.campaignId) })
    await commit(job, { budget: await settleBudget(doc.budget, job.settings) })
    const run = asks(job, doc.round)
    const { codes, text: options } = await conceptOptions(doc.level)
    const { count, level, idea, ideas } = doc
    const ask = { count, level, idea, ideas, experience: doc.context!.experience }
    const own = instructionsOf(job)
    const fit = <K extends keyof PregenContext>(stage: PregenStage, context: Pick<PregenContext, K>, ...fixed: string[]) => fitContext(job as unknown as DraftJob, run, stage, context, [...fixed, idea, ...ideas, " ".repeat(8000)])

    const chosen = groupInstructions(own)
    const all = await fit("group", doc.context!, chosen, options)
    const picks = await corrected((retry) => run("group", groupOutput, { instructions: chosen, prompt: groupPrompt(all, ask, options, retry) }), (output) => settleGroup(output, count, codes))
    // O texto que os jogadores leem sai de outro pedido, que não recebe a preparação nem a ligação oculta.
    const told = conceptInstructions(own)
    const { party, offered, bank } = doc.context!
    const known = await fit("concept", { public: doc.context!.public, offered }, told)
    const taken = new Set(`${party}\n${bank}`.split("\n").map((line) => nameKey(line.split(":")[0]!)))
    const concepts = await corrected((retry) => run("concept", conceptOutput, { instructions: told, prompt: conceptPrompt(known, ask, picks, retry) }), (output) => settleConcepts(output, picks, taken))
    const now = Date.now()
    const rows = concepts.map((concept, i): PregenDraftDoc => ({
        _id: randomUUID(),
        campaignId: doc.campaignId,
        ownerId: doc.ownerId,
        instance: instance(),
        batchId: doc._id,
        n: i + 1,
        revision: 1,
        level: doc.level,
        status: "draft",
        concept,
        conceptRound: doc.round,
        idea: [doc.idea, doc.ideas[i]].filter(Boolean).join("\n"),
        pregenId: null,
        look: "",
        parts: { sheet: newPart("queued"), story: newPart("waiting"), guide: newPart("waiting"), portrait: newPart(doc.portraits ? "waiting" : "skipped") },
        busy: true,
        attempts: 0,
        next: now,
        createdAt: now,
        updatedAt: now,
    }))
    await ownerTransaction(doc.campaignId, doc.ownerId, async (_viewer, session) => {
        await commit(job, { state: "ready", failure: null, busy: false, attempts: 0 }, { session, bump: true })
        await pregenDrafts().insertMany(rows, { session })
    })
    return rows.length
}

/* ------------------------------------------------------------------ gravação */

type Doc = HydratedDocument<PregenAggregate>
/** Grava uma parte se o mestre não mexeu nela desde o pedido. `false`: nada foi escrito. */
export async function savePart(job: DraftJob, part: PregenPart, write: (doc: Doc, session: ClientSession) => void, draft: Partial<PregenDraftDoc> = {}, bump = true) {
    const { campaignId, ownerId, pregenId } = job.doc
    const parts = await ownerTransaction(campaignId, ownerId, async (_viewer, session) => {
        await CampaignModel.updateOne({ _id: campaignId }, { $inc: { revision: 1 } }, { session, timestamps: false })
        const doc = await Pregens.findOne({ _id: pregenId, campaignId, active: true }).session(session)
        // Saiu do banco: o mestre descartou enquanto a IA escrevia.
        if (!doc) throw new LostLease()
        const state = job.doc.parts[part]
        if (doc.available || doc.claimedBy || (await readMarks(pregenId!, session))?.[part] !== state.seen) throw new PregenError("changed")
        write(doc, session)
        if (bump) doc.revision++
        doc.updatedBy = ownerId
        await doc.save({ session })
        return finish(job, part, (await readMarks(pregenId!, session))!, draft, session)
    })
    Object.assign(job.doc, draft, { parts })
    await auditPregenDrafts(ownerId, pregenId!, { campaignId, operation: `criação com IA: ${part}` })
}
async function finish(job: DraftJob, part: PregenPart, marks: Record<PregenPart, string>, draft: Partial<PregenDraftDoc>, session: ClientSession, first = false): Promise<PregenParts> {
    const parts = { ...job.doc.parts }
    // Daqui em diante, o que o mestre escrever nas outras partes é dele.
    if (first) for (const other of ["story", "guide", "portrait"] as const) parts[other] = { ...parts[other], seen: marks[other] }
    parts[part] = { ...parts[part], state: "ready", failure: null, problems: undefined, written: marks[part], seen: marks[part], at: Date.now() }
    await commit(job, { ...draft, parts }, { session })
    return parts
}

/* ------------------------------------------------------------------ ficha */

/** Partes da ficha que não vêm do montador e sobrevivem a uma ficha refeita. */
const KEPT = [...STORY_FIELDS, "name", "photo", "slug", "userId"] as const
/** Troca só o que saiu do catálogo neste personagem. Os outros do grupo não mudam, e o mestre é avisado. */
async function swapRefs(job: DraftJob, gone: readonly GoneRef[]) {
    const { doc } = job
    const concept = doc.concept!
    const { guidance, round } = doc.parts.sheet
    const { codes, text: options } = await conceptOptions(doc.level, gone.map(({ key }) => key))
    const instructions = swapInstructions(instructionsOf(job))
    const next = await corrected(
        (retry) => asks(job, round)("concept", swapOutput, { instructions, prompt: swapPrompt(concept, gone.map((ref) => ref.text), options, { idea: doc.idea, guidance }, retry) }),
        (output): { value: PregenConcept } | { problems: string[] } => {
            const value: PregenConcept = { ...concept, concept: output.concept, hook: output.hook }
            const problems: string[] = []
            for (const { key } of gone) {
                const prefix = { race: "R", class: "C", origin: "O" }[key]
                const found = codes.find(output[key], prefix)
                if (found) value[key] = found
                else problems.push(`“${output[key]}” não está na lista. Use um código ${prefix} em \`${key}\`.`)
            }
            return problems.length ? { problems } : { value }
        },
    )
    await commit(job, { concept: next, swapped: [...(doc.swapped ?? []), ...gone.map(({ key, text }) => `${text} A IA pôs “${next[key].name}” no lugar. Confira o conceito e a história.`)] })
}
export async function runSheet(job: DraftJob) {
    const { doc } = job
    const { level } = doc
    const { guidance, round } = doc.parts.sheet
    let found = await sheetOptions(doc.concept!, level)
    if (found.gone) {
        await swapRefs(job, found.gone)
        found = await sheetOptions(doc.concept!, level)
    }
    if (found.gone) throw new PregenError("choices", found.gone.map((ref) => ref.text))
    const options = found
    const concept = doc.concept!
    const run = asks(job, round)
    const instructions = sheetInstructions(instructionsOf(job))
    const _id = doc.pregenId ? new Types.ObjectId(doc.pregenId) : new Types.ObjectId()
    const sheet = await corrected(
        (retry) => run("sheet", sheetOutput, { instructions, prompt: sheetPrompt(concept, options.text, { idea: doc.idea, guidance, experience: doc.context?.experience ?? "" }, retry) }),
        async (output) => {
            const settled = await settleSheet(concept, level, output, options)
            if ("problems" in settled) return settled
            const value = await computeSheet(_id, concept.name, level, settled)
            const problems = combatGaps(value.items, value.attacks, strikesOf(value, await loadCheckSpells([value])))
            return problems.length ? { problems } : { value }
        },
    )
    const rows = (list: Record<string, unknown>[]) => list.map((row) => ({ ...row, _id: new Types.ObjectId(), sheetId: _id }))
    const content = { items: rows(sheet.items), spells: rows(sheet.spells), attacks: rows(sheet.attacks), traits: [], feats: [] }
    if (doc.pregenId)
        return savePart(
            job,
            "sheet",
            (saved) => {
                const old = saved.sheet.toObject() as unknown as Record<string, unknown>
                saved.set({ ...content, sheet: { ...sheet.set, ...Object.fromEntries(KEPT.map((key) => [key, old[key]])), _id } })
            },
        )
    const { campaignId, ownerId } = doc
    const pregenId = String(_id)
    const parts = await ownerTransaction(campaignId, ownerId, async (_viewer, session) => {
        await CampaignModel.updateOne({ _id: campaignId }, { $inc: { revision: 1 } }, { session, timestamps: false })
        await new Pregens({
            _id,
            campaignId,
            createdBy: ownerId,
            updatedBy: ownerId,
            operation: doc._id,
            review: true,
            sheet: { ...sheet.set, _id, slug: `preparado-${_id}`, userId: ownerId, photo: null },
            ...content,
            brief: { public: { concept: concept.concept, role: concept.role, hook: concept.hook, relations: concept.relations } },
        }).save({ session })
        return finish(job, "sheet", (await readMarks(pregenId, session))!, { pregenId }, session, true)
    })
    Object.assign(doc, { pregenId, parts })
    await auditPregenDrafts(ownerId, pregenId, { campaignId, operation: "criação com IA: ficha", review: true })
}

/* ------------------------------------------------------------------ textos */

const storyText = (doc: StoredPregen) => {
    const sheet = doc.sheet as unknown as Record<string, string | null | undefined>
    return STORY_FIELDS.map((key) => String(sheet[key] ?? "").replace(/<[^>]*>/g, " ").trim()).filter(Boolean).join("\n")
}
/** O contexto e a ficha como está agora, com o que o mestre mudou nela. */
async function prepared(job: DraftJob): Promise<{ context: PregenContext; saved: StoredPregen; self: PregenConcept; digest: string }> {
    await commit(job, { budget: await settleBudget(job.doc.budget, job.settings) })
    const saved = await Pregens.findOne({ _id: job.doc.pregenId, active: true }).lean<StoredPregen>()
    if (!saved) throw new LostLease()
    return { context: job.doc.context!, saved, self: currentConcept(job.doc.concept!, saved), digest: sheetDigest(saved) }
}

export async function runStory(job: DraftJob) {
    const { doc } = job
    const { guidance, round } = doc.parts.story
    const { context, self, digest } = await prepared(job)
    const run = asks(job, round)
    const instructions = storyInstructions(instructionsOf(job))
    // Só o bloco público entra: o que é do mestre não chega a este pedido.
    const known = await shorten({ budget: doc.budget!, width: 2 }, condenser(run, "story"), context.public, roomFor(doc.budget!, doc.budget!.share, instructions, digest, guidance, " ".repeat(6000)))
    const output = await run("story", storyOutput, { instructions, prompt: storyPrompt(self, digest, { public: known }, guidance) })
    const html = Object.fromEntries(await Promise.all((["history", "personalityTraits", "ideals", "bonds", "flaws", "appearance"] as const).map(async (key) => [key, await textToSheetHtml(output[key])] as const)))
    const { age, height, weight, eyes, skin, hair, hook, relations, look } = output
    await savePart(
        job,
        "story",
        (saved) => {
            saved.sheet.set({ ...html, age, height, weight, eyes, skin, hair })
            saved.brief = { ...saved.brief, public: { concept: saved.brief?.public?.concept || doc.concept!.concept, role: saved.brief?.public?.role ?? doc.concept!.role, hook, relations } }
            saved.markModified("brief")
        },
        { look },
    )
}

export async function runGuide(job: DraftJob) {
    const { doc } = job
    const { guidance, round } = doc.parts.guide
    const { context, saved, self, digest } = await prepared(job)
    const story = storyText(saved)
    const run = asks(job, round)
    const instructions = guideInstructions(instructionsOf(job))
    const fitted = await fitContext(job, run, "guide", context, [instructions, digest, story, guidance, " ".repeat(6000)])
    const { ties, notes, ...holder } = await run("guide", guideOutput, { instructions, prompt: guidePrompt(self, digest, story, fitted, guidance) })
    await savePart(job, "guide", (row) => {
        row.brief = { ...row.brief, holder, master: { ties, notes } }
        row.markModified("brief")
    })
}

