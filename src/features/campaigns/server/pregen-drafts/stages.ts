import { randomUUID } from "node:crypto"
import { Types, type ClientSession, type HydratedDocument } from "mongoose"
import { textToSheetHtml } from "@/features/maddox/server/sheet-builder"
import { CampaignModel } from "../../models"
import { pregenDrafts, type PregenDraftDoc } from "../../models/pregen-drafts"
import { Pregens, type PregenAggregate } from "../../models/pregens"
import { PREGEN_LIMITS as L, type PregenFailure, type PregenPart } from "../../pregens/constants"
import type { PregenConcept, PregenContext, PregenParts, PregenPartState } from "../../pregens/types"
import { nameKey } from "../../journal/aliases"
import { ownerTransaction } from "../journal/entries"
import { instance } from "../materials/uploads"
import { roomFor, settleBudget } from "../structure/capacity"
import { LostLease } from "../structure/job"
import { condenser, shorten } from "../structure/reading"
import { asks, commit, type BatchJob, type DraftJob, type PregenStage, type QueueJob } from "./job"
import { readContext } from "./context"
import { readMarks, STORY_FIELDS, type StoredPregen } from "./marks"
import { conceptOutput, guideOutput, sheetOutput, storyOutput, type ConceptOutput } from "./outputs"
import { conceptInstructions, conceptPrompt, guideInstructions, guidePrompt, sheetInstructions, sheetPrompt, storyInstructions, storyPrompt } from "./prompts"
import { auditPregenDrafts } from "./realtime"
import { computeSheet, conceptOptions, settleSheet, sheetOptions, type Codes } from "./sheet"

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
async function fitContext(job: Pick<QueueJob<PregenDraftDoc>, "doc">, run: ReturnType<typeof asks>, stage: PregenStage, context: PregenContext, fixed: readonly string[]): Promise<PregenContext> {
    const budget = job.doc.budget!
    // Títulos e molduras dos blocos.
    const room = roomFor(budget, budget.total, ...fixed) - 2000
    const keys = (Object.keys(context) as (keyof PregenContext)[]).sort((a, b) => context[a].length - context[b].length)
    const out = { ...context }
    let left = room
    for (const [i, key] of keys.entries()) {
        out[key] = await shorten({ budget, width: 2 }, condenser(run, stage), context[key], Math.floor(left / (keys.length - i)))
        left -= out[key].length
    }
    return out
}

/* ------------------------------------------------------------------ grupo */

function settleConcepts({ members }: ConceptOutput, count: number, codes: Codes): { concepts: PregenConcept[] } | { problems: string[] } {
    const problems: string[] = []
    if (members.length !== count) problems.push(`Foram pedidos ${count} personagens e vieram ${members.length}.`)
    const pick = (value: string, prefix: string, label: string, name: string) => {
        const found = codes.find(value, prefix)
        if (!found) problems.push(`${name}: ${label} “${value}” não está na lista. Use um código ${prefix}.`)
        return found ?? { id: "", name: "" }
    }
    const names = new Set<string>()
    const concepts = members.map((row): PregenConcept => {
        if (names.has(nameKey(row.name))) problems.push(`Há dois personagens com o nome ${row.name}.`)
        names.add(nameKey(row.name))
        return { ...row, race: pick(row.race, "R", "raça", row.name), class: pick(row.class, "C", "classe", row.name), origin: pick(row.origin, "O", "origem", row.name) }
    })
    return problems.length ? { problems } : { concepts }
}

export const newPart = (state: PregenPartState["state"]): PregenPartState => ({ state, failure: null, round: 1, guidance: "" })

export async function runConcept(job: BatchJob) {
    const { doc } = job
    if (!doc.context) await commit(job, { context: await readContext(doc.campaignId) })
    await commit(job, { budget: await settleBudget(doc.budget, job.settings) })
    const run = asks(job, doc.round)
    const { codes, text: options } = await conceptOptions(doc.level)
    const instructions = conceptInstructions(instructionsOf(job))
    const ask = { count: doc.count, level: doc.level, idea: doc.idea, ideas: doc.ideas, options }
    const context = await fitContext(job as unknown as DraftJob, run, "concept", doc.context!, [instructions, options, doc.idea, ...doc.ideas, " ".repeat(8000)])
    let concepts: PregenConcept[] | null = null
    let problems: string[] = []
    let previous: unknown
    for (let turn = 0; turn <= L.corrections && !concepts; turn++) {
        const output = await run("concept", conceptOutput, { instructions, prompt: conceptPrompt(context, { ...ask, problems, previous }) })
        const settled = settleConcepts(output, doc.count, codes)
        if ("concepts" in settled) concepts = settled.concepts
        else [problems, previous] = [settled.problems, output]
    }
    if (!concepts) throw new PregenError("choices", problems)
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
        digest: "",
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
export async function runSheet(job: DraftJob) {
    const { doc } = job
    const { concept, level } = doc
    const { guidance, round } = doc.parts.sheet
    const options = await sheetOptions(concept!, level)
    if ("problems" in options) throw new PregenError("choices", options.problems)
    const run = asks(job, round)
    const instructions = sheetInstructions(instructionsOf(job))
    let settled: Awaited<ReturnType<typeof settleSheet>> = { problems: [] }
    let previous: unknown
    for (let turn = 0; turn <= L.corrections && "problems" in settled; turn++) {
        const output = await run("sheet", sheetOutput, { instructions, prompt: sheetPrompt(concept!, options.text, { idea: doc.idea, guidance, experience: doc.context?.experience ?? "", problems: settled.problems, previous }) })
        settled = await settleSheet(concept!, level, output, options)
        previous = output
    }
    if ("problems" in settled) throw new PregenError("choices", settled.problems)

    const _id = doc.pregenId ? new Types.ObjectId(doc.pregenId) : new Types.ObjectId()
    const { sheet, digest } = await computeSheet(_id, concept!.name, level, settled)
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
            { digest },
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
            brief: { public: { concept: concept!.concept, role: concept!.role, hook: concept!.hook, relations: concept!.relations } },
        }).save({ session })
        return finish(job, "sheet", (await readMarks(pregenId, session))!, { digest, pregenId }, session, true)
    })
    Object.assign(doc, { digest, pregenId, parts })
    await auditPregenDrafts(ownerId, pregenId, { campaignId, operation: "criação com IA: ficha", review: true })
}

/* ------------------------------------------------------------------ textos */

const storyText = (doc: StoredPregen) => {
    const sheet = doc.sheet as unknown as Record<string, string | null | undefined>
    return STORY_FIELDS.map((key) => String(sheet[key] ?? "").replace(/<[^>]*>/g, " ").trim()).filter(Boolean).join("\n")
}
async function prepared(job: DraftJob): Promise<PregenContext> {
    await commit(job, { budget: await settleBudget(job.doc.budget, job.settings) })
    return job.doc.context!
}

export async function runStory(job: DraftJob) {
    const { doc } = job
    const { guidance, round } = doc.parts.story
    const context = await prepared(job)
    const run = asks(job, round)
    const instructions = storyInstructions(instructionsOf(job))
    // Só o bloco público entra: o que é do mestre não chega a este pedido.
    const known = await shorten({ budget: doc.budget!, width: 2 }, condenser(run, "story"), context.public, roomFor(doc.budget!, doc.budget!.share, instructions, doc.digest, guidance, " ".repeat(6000)))
    const output = await run("story", storyOutput, { instructions, prompt: storyPrompt(doc.concept!, doc.digest, { public: known }, guidance) })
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
    const [context, saved] = await Promise.all([prepared(job), Pregens.findOne({ _id: doc.pregenId, active: true }).lean<StoredPregen>()])
    if (!saved) throw new LostLease()
    const story = storyText(saved)
    const run = asks(job, round)
    const instructions = guideInstructions(instructionsOf(job))
    const fitted = await fitContext(job, run, "guide", context, [instructions, doc.digest, story, guidance, " ".repeat(6000)])
    const { ties, notes, ...holder } = await run("guide", guideOutput, { instructions, prompt: guidePrompt(doc.concept!, doc.digest, story, fitted, guidance) })
    await savePart(job, "guide", (row) => {
        row.brief = { ...row.brief, holder, master: { ties, notes } }
        row.markModified("brief")
    })
}

