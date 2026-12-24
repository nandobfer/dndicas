import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { deployment } from "@/lib/integrations/deployment"
import { HISTORY_FAILURES, HISTORY_LIMITS as L, HISTORY_STAGES, roleOf } from "../../history/constants"
import type { HistoryChoicesDto, HistoryDto, HistoryEstimateDto, HistoryItemDto, HistoryRunDto } from "../../history/dto"
import { veilNotes } from "../../history/notes"
import type { HistoryStartInput } from "../../history/schema"
import { effective, sourceId, type HistoryContent, type HistoryItem, type HistorySide, type HistorySource } from "../../history/types"
import { alertsOf, sessionPlaces } from "../../history/view"
import { histories, type HistoryDoc } from "../../models/history"
import { JournalEntries, JournalNotes, JournalStates, type JournalEntryDoc, type JournalNoteDoc, type JournalStateDoc } from "../../models/journal"
import { materials, versions } from "../../models/materials"
import { plays } from "../../models/plays"
import { sessions } from "../../models/recordings"
import { analyses } from "../../models/session-analysis"
import { structureStages } from "../../models/structure"
import { planTree } from "../../plan/tree"
import { loadRecords } from "../analysis/records"
import { planDocOf } from "../chapters/round"
import { loadViewer, noteVisibilityFilter, type JournalViewer } from "../journal/visibility"
import type { Master } from "../materials/access"
import { contentOf } from "../plan/plan"
import { stageId } from "../structure/ai"
import { CHARS_PER_TOKEN, costDto, paidRows, priceOf } from "../structure/costs"
import { sourcesDto } from "../structure/queries"
import { excerptOf } from "../world/records"
import { goneNotes, loadItems, ownEntries, settleItem } from "./items"
import { HISTORY_ORIGIN } from "./job"
import { readInstructions, readPrompt } from "./prompts"
import { configOf, loadPlays, loadReading } from "./sources"

/** Leituras da reconstrução (DND-145). Os DTOs são montados campo a campo; posse, identidade interna e o que a retirada usa não saem. */
const shown = (content: HistoryContent): HistoryContent => {
    const side = (row: HistorySide): HistorySide => ({ ...row, notes: undefined })
    return { ...content, notes: undefined, sessionNotes: undefined, sides: content.sides && [side(content.sides[0]), side(content.sides[1])] }
}
const itemDto = ({ id, kind, status, certainty, machine, edit, sources, target, options, chosen, choice, alerts, update, applied, revision }: HistoryItem): HistoryItemDto => ({
    id, kind, status, certainty, machine: shown(machine), edit, sources, target, options, chosen, choice, alerts: alertsOf({ alerts, edit }), update: update && { ...update, machine: shown(update.machine) }, revision,
    applied: applied && { at: applied.at, batch: applied.batch, uncertain: applied.uncertain, ...(applied.entry ? { entry: { id: applied.entry.id } } : {}), ...(applied.play ? { play: { id: applied.play.id } } : {}) },
})

export async function readHistory(master: Master): Promise<HistoryDto> {
    const { campaignId } = master
    const { settings } = await loadCampaignStructurer()
    const [doc, stored, ai, planDoc, state] = await Promise.all([
        histories().findOne({ _id: campaignId }),
        loadItems(campaignId),
        structurerAvailability(settings),
        planDocOf(campaignId),
        JournalStates.findOne({ campaignId }).select({ draft: 1, revision: 1 }).lean<Pick<JournalStateDoc, "draft" | "revision">>(),
    ])
    const plan = contentOf(planDoc)
    const { sequence, ancestorsOf } = planTree(plan)
    const base: HistoryDto = {
        campaignId,
        canEdit: master.status === "active",
        ai: { available: ai.available, reason: ai.available ? null : HISTORY_FAILURES.unavailable },
        run: null,
        items: [],
        sessions: [],
        records: [],
        plan: { revision: planDoc?.revision ?? 0, current: plan.currentNodeId, nodes: sequence.map(({ id, kind, title, summary, entryId }) => ({ id, kind, title, summary, entryId, depth: ancestorsOf(id).length })) },
        state: { revision: state?.revision ?? 0, situation: state?.draft?.situation ?? "", pendingDecision: state?.draft?.pendingDecision ?? "" },
        sources: { titles: {}, labels: {} },
    }
    if (!doc) return base

    const viewer = await loadViewer(campaignId, master.userId)
    const [records, played, gone] = await Promise.all([loadRecords(campaignId, null), loadPlays(campaignId), goneNotes(viewer, stored)])
    const own = ownEntries(stored)
    const items = stored.map((item) => veilNotes(settleItem(item, records, own), stored, gone))
    const wanted = new Set(items.flatMap((item) => [...item.options, ...(item.target ? [item.target] : []), ...(item.applied?.entry ? [`entry:${item.applied.entry.id}`] : [])]))
    const cited = items.flatMap((item) => [...item.sources, ...(item.update?.sources ?? []), ...(effective(item).book?.sources ?? []), ...(item.machine.sides ?? []).flatMap((side) => side.sources)])
    return {
        ...base,
        run: await runDto(doc),
        items: items.map(itemDto),
        sessions: sessionPlaces(items, Date.now(), new Map(played.map((play) => [play._id, play.startedAt]))),
        // O mestre pode apontar qualquer registro da campanha; o texto vai só nos que a proposta cita.
        records: records.map(({ id, same, kind, title, entry }) => {
            const known = wanted.has(id) || (same !== undefined && wanted.has(same))
            return { id, kind, title, excerpt: known ? excerptOf(entry?.body ?? "", 160) : "", entry: entry && { id: entry.id, revision: entry.revision, body: known ? entry.body : "", visibility: entry.visibility.mode } }
        }),
        sources: await citedDto(viewer, cited),
    }
}

async function citedDto(viewer: JournalViewer, sources: readonly HistorySource[]): Promise<HistoryDto["sources"]> {
    const { campaignId } = viewer
    const of = (kind: HistorySource["kind"]) => [...new Set(sources.filter((source) => source.kind === kind).map(sourceId))]
    const [books, entries, notes, played, recorded] = await Promise.all([
        sourcesDto(campaignId, sources.flatMap((source) => (source.kind === "material" ? [source] : []))),
        JournalEntries.find({ campaignId, _id: { $in: of("entry") } }).select({ "draft.title": 1 }).lean<Pick<JournalEntryDoc, "_id" | "draft">[]>(),
        JournalNotes.find({ ...noteVisibilityFilter(viewer), _id: { $in: of("note") } }).select({ title: 1 }).lean<Pick<JournalNoteDoc, "_id" | "title">[]>(),
        plays().find({ campaignId, $or: [{ _id: { $in: of("play") } }, { analysisId: { $in: of("analysis") } }, { recordings: { $in: of("analysis") } }] }, { projection: { title: 1, analysisId: 1, recordings: 1 } }).toArray(),
        of("analysis").length ? sessions().find({ instance: deployment("livekit").instance, campaignId, _id: { $in: of("analysis") } }, { projection: { startedAt: 1 } }).toArray() : [],
    ])
    return {
        labels: books.labels,
        titles: Object.fromEntries([
            ...Object.entries(books.titles).map(([id, title]) => [`material:${id}`, title]),
            ...entries.map((row) => [`entry:${row._id}`, row.draft.title]),
            ...notes.map((row) => [`note:${row._id}`, row.title]),
            ...recorded.map((row) => [`analysis:${row._id}`, `Gravação de ${new Date(row.startedAt).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}`]),
            ...played.flatMap((row) => [[`play:${row._id}`, row.title], ...[row.analysisId, ...row.recordings].flatMap((id) => (id ? [[`analysis:${id}`, row.title]] : []))]),
        ]),
    }
}

async function runDto(doc: HistoryDoc): Promise<HistoryRunDto> {
    const { config } = doc
    const [docs, cost] = await Promise.all([
        materials().find({ campaignId: doc._id, _id: { $in: config.materials.map((row) => row.materialId) } }, { projection: { title: 1, current: 1 } }).toArray(),
        paidRows(HISTORY_ORIGIN, doc._id).then((rows) => costDto(rows, doc.round, HISTORY_STAGES)),
    ])
    const byId = new Map(docs.map((row) => [row._id, row]))
    return {
        revision: doc.revision,
        mode: doc.mode,
        state: doc.state,
        failure: doc.state === "failed" && doc.failure ? HISTORY_FAILURES[doc.failure] : null,
        config: { ...config, materials: config.materials.map((row) => row.materialId).filter((id) => byId.has(id)) },
        progress: doc.progress,
        gaps: doc.gaps.map((gap) => ({ ...gap, title: byId.get(gap.materialId)?.title ?? "Material excluído" })),
        missing: doc.missing,
        trimmed: doc.trimmed,
        outdated: config.materials.filter((row) => byId.has(row.materialId) && byId.get(row.materialId)!.current !== row.version).length,
        ...cost,
        finishedAt: doc.finishedAt ? new Date(doc.finishedAt).toISOString() : null,
    }
}

/** O que a campanha tem para ler. As notas são só as que o mestre já pode ler. */
export async function readChoices(master: Master): Promise<HistoryChoicesDto> {
    const { campaignId, userId } = master
    const viewer = await loadViewer(campaignId, userId)
    const [books, journal, played, analysed, notes] = await Promise.all([
        materials().find({ campaignId, movedTo: { $exists: false } }).sort({ title: 1 }).toArray(),
        JournalEntries.countDocuments({ campaignId, deletedAt: null, happened: true, kind: { $ne: "encounter" } }),
        plays().find({ campaignId, status: "closed" }, { projection: { title: 1, startedAt: 1, when: 1, analysisId: 1, recordings: 1 } }).sort({ startedAt: 1, _id: 1 }).limit(L.sessions).toArray(),
        analyses().find({ campaignId, published: { $gt: 0 } }, { projection: { _id: 1 } }).toArray(),
        JournalNotes.find(noteVisibilityFilter(viewer)).sort({ updatedAt: -1 }).limit(L.notes).lean<JournalNoteDoc[]>(),
    ])
    const current = books.length ? await versions().find({ campaignId, $or: books.map((doc) => ({ material: doc._id, version: doc.current })) }).toArray() : []
    const byMaterial = new Map(current.map((row) => [row.material, row]))
    const taken = new Set(played.flatMap((play) => [play.analysisId, ...play.recordings]))
    const reviewed = new Set(analysed.map((row) => row._id))
    const free = [...reviewed].filter((id) => !taken.has(id))
    const recorded = free.length ? await sessions().find({ instance: deployment("livekit").instance, campaignId, open: false, _id: { $in: free } }, { projection: { startedAt: 1 } }).sort({ startedAt: 1 }).limit(L.sessions).toArray() : []
    return {
        materials: books.map((doc) => {
            const version = byMaterial.get(doc._id)
            return { id: doc._id, title: doc.title, role: roleOf(doc.category), pages: version?.total ?? 0, ready: Boolean(version && version.counts.done > 0) }
        }),
        journal,
        plays: played.map((play) => ({ id: play._id, title: play.title, startedAt: play.startedAt, ...(play.when ? { when: play.when } : {}), analysed: [play.analysisId, ...play.recordings].some((id) => id && reviewed.has(id)) })),
        analyses: recorded.map((row) => ({ id: row._id, startedAt: row.startedAt })),
        notes: notes.map((note) => ({ id: String(note._id), title: note.title, excerpt: excerptOf(note.body, 120), mine: note.memberId === viewer.memberId })),
    }
}

/* ------------------------------------------------------------------ estimativa */

const STEP_TOKENS = { input: 25_000, output: 5000 }
const READ_OUTPUT = 3000

/** Chamadas e custo previstos: o que já foi lido não é pago de novo. */
export async function estimateHistory(master: Master, input: HistoryStartInput): Promise<HistoryEstimateDto> {
    const { campaignId, userId } = master
    const [{ settings }, config, known] = await Promise.all([loadCampaignStructurer(), configOf(campaignId, input), loadPlays(campaignId)])
    const { blocks } = await loadReading(campaignId, userId, config, known)
    const instructions = readInstructions(settings.structurer.instructions)
    const requests = blocks.map(readPrompt).map((prompt) => ({ id: stageId(campaignId, "read", { instructions, prompt }), size: instructions.length + prompt.length }))
    const paid = new Set((await structureStages().find({ _id: { $in: requests.map((row) => row.id) } }, { projection: { _id: 1 } }).toArray()).map((row) => row._id))
    const reads = requests.filter((row) => !paid.has(row.id))
    // Sessões, acontecimentos (em partes), quem é quem e a comparação com o plano ou o livro.
    const steps = blocks.length ? 3 + Math.max(1, Math.ceil(blocks.filter((block) => block.role === "history").length / 6)) : 0
    const requested = [...reads.map((row) => ({ input: Math.ceil(row.size / CHARS_PER_TOKEN), output: READ_OUTPUT })), ...Array.from({ length: steps }, () => STEP_TOKENS)]
    return { calls: reads.length + steps, usd: (await priceOf(settings, [requested]))[0] ?? null }
}
