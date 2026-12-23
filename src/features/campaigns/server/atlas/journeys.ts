import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { ATLAS_LIMITS as L } from "../../atlas/constants"
import { keepTraces } from "../../atlas/journeys"
import type { JourneyChanges, JourneyInput, JourneyStop, JourneyTrace } from "../../atlas/schema"
import type { AtlasSuggestionDto } from "../../atlas/types"
import { AtlasJourneys, type AtlasJourneyDoc } from "../../models/atlas"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { CampaignPlans, type CampaignPlanDoc } from "../../models/plan"
import { plays } from "../../models/plays"
import { entriesOf } from "../../plan/view"
import type { JournalViewer } from "../journal/visibility"
import type { Master } from "../materials/access"
import { contentOf as planContent } from "../plan/plan"
import { auditAtlas, notifyAtlas, type AtlasAudience } from "./realtime"
import { atlasConflict, atlasTransaction, badReference, checkVisibility, limited, requireEntries, requireInside, requireNode, same, type Written } from "./store"

/** Rotas percorridas e itinerários planejados (DND-140). Nenhuma parada entra sozinha: citar um lugar não prova que o grupo foi até ele. */

const missingJourney = () => new DomainError(404, "Esta rota não existe mais.", "JOURNEY_NOT_FOUND")
const audienceOf = ({ visibility }: Pick<AtlasJourneyDoc, "visibility">): AtlasAudience => ({ visibility, entryId: null })

async function finish(viewer: JournalViewer, result: Written, acao: "CRIAR" | "ATUALIZAR" | "EXCLUIR", action: string, extra: Record<string, unknown> = {}) {
    if (result.changed) {
        await auditAtlas(viewer.userId, "ViagemAtlas", result.id, acao, { campaignId: viewer.campaignId, action, revision: result.revision, ...extra })
        await notifyAtlas(viewer.campaignId, viewer.ownerId, result.audience)
    }
    return { id: result.id, revision: result.revision }
}

/** Só o que foi acrescentado agora precisa existir: um local excluído depois não impede outra mudança. */
async function check(campaignId: string, stops: readonly JourneyStop[], traces: readonly JourneyTrace[], before: Pick<AtlasJourneyDoc, "stops" | "traces"> | null, session: ClientSession) {
    if (new Set(stops.map((stop) => stop.id)).size !== stops.length) throw badReference("Há paradas repetidas.")
    const known = new Set(before?.stops.map((stop) => stop.entryId))
    await requireEntries(campaignId, stops.flatMap(({ entryId }) => (known.has(entryId) ? [] : [entryId])), session, "location")
    const drawn = new Set(before?.traces.map((trace) => JSON.stringify(trace)))
    const kept = keepTraces(traces, stops)
    for (const trace of kept) if (!drawn.has(JSON.stringify(trace))) await requireInside(await requireNode(campaignId, trace.nodeId, session), trace.points, session)
    return kept
}

export async function createJourney(master: Master, operation: string, input: JourneyInput) {
    const { viewer, ...result } = await atlasTransaction(master.campaignId, master.userId, async (viewer, session) => {
        const { campaignId, userId } = viewer
        const done = await AtlasJourneys.findOne({ campaignId, operation }).session(session).lean()
        if (done) return { viewer, ...same(done) }
        if ((await AtlasJourneys.countDocuments({ campaignId }).session(session)) >= L.journeys) throw limited(`O atlas aceita até ${L.journeys} rotas.`)
        const traces = await check(campaignId, input.stops, input.traces, null, session)
        const visibility = await checkVisibility(campaignId, input.visibility, session)
        const [journey] = await AtlasJourneys.create([{ ...input, traces, visibility, campaignId, createdBy: userId, updatedBy: userId, operation }], { session })
        return { viewer, id: String(journey!._id), revision: 1, changed: true, audience: [{ visibility, entryId: null }] }
    })
    return finish(viewer, result, "CRIAR", "criar-rota", { kind: input.kind })
}

export async function updateJourney(master: Master, id: string, revision: number, operation: string, changes: JourneyChanges) {
    const { viewer, ...result } = await atlasTransaction(master.campaignId, master.userId, async (viewer, session) => {
        const { campaignId, userId } = viewer
        const journey = await AtlasJourneys.findOne({ campaignId, _id: id }).session(session).lean<AtlasJourneyDoc>()
        if (!journey) throw missingJourney()
        if (journey.lastOperation === operation) return { viewer, ...same(journey) }
        if (journey.revision !== revision) throw atlasConflict()
        const stops = changes.stops ?? journey.stops
        const traces = await check(campaignId, stops, changes.traces ?? journey.traces, journey, session)
        const visibility = changes.visibility ? await checkVisibility(campaignId, changes.visibility, session) : journey.visibility
        await AtlasJourneys.updateOne({ _id: id }, { $set: { ...changes, stops, traces, visibility, updatedBy: userId, lastOperation: operation }, $inc: { revision: 1 } }, { session })
        return { viewer, id, revision: revision + 1, changed: true, audience: [audienceOf(journey), { visibility, entryId: null }] }
    })
    return finish(viewer, result, "ATUALIZAR", "mudar-rota", { fields: Object.keys(changes) })
}

export async function removeJourney(master: Master, id: string, revision: number) {
    const { viewer, ...result } = await atlasTransaction(master.campaignId, master.userId, async (viewer, session) => {
        const journey = await AtlasJourneys.findOne({ campaignId: viewer.campaignId, _id: id }).session(session).lean<AtlasJourneyDoc>()
        if (!journey) return { viewer, id, revision, changed: false, audience: [] as AtlasAudience[] }
        if (journey.revision !== revision) throw atlasConflict()
        await AtlasJourneys.deleteOne({ _id: id }, { session })
        return { viewer, id, revision, changed: true, audience: [audienceOf(journey)] }
    })
    return finish(viewer, result, "EXCLUIR", "apagar-rota")
}

type Row = Pick<JournalEntryDoc, "_id" | "draft" | "createdAt">
/**
 * Paradas que a história sugere: os locais das cenas concluídas no Escudo do Mestre e os dos acontecimentos marcados "Já aconteceu",
 * na ordem em que se deram. As que a rota já tem, ou que o mestre dispensou, não voltam.
 */
export async function suggestStops(campaignId: string, journeyId: string | null): Promise<AtlasSuggestionDto[]> {
    const journey = journeyId ? await AtlasJourneys.findOne({ campaignId, _id: journeyId }).lean<AtlasJourneyDoc>() : null
    if (journeyId && !journey) throw missingJourney()
    const known = new Set([...(journey?.dismissed ?? []), ...(journey?.stops ?? []).flatMap((stop) => stop.source.key || [])])
    const [sessions, plan, happened] = await Promise.all([
        plays().find({ campaignId }).sort({ startedAt: 1 }).toArray(),
        CampaignPlans.findOne({ campaignId }).lean<CampaignPlanDoc>(),
        JournalEntries.find({ campaignId, deletedAt: null, happened: true, kind: { $in: ["chapter", "event"] } }).select({ "draft.title": 1, "draft.refs": 1, "draft.timeline": 1, createdAt: 1 }).lean<Row[]>(),
    ])
    const nodes = new Map(planContent(plan).nodes.map((node) => [node.id, node]))
    const found: { key: string; source: "entry" | "play"; entryId: string; reason: string; when: string; at: number }[] = []
    for (const play of sessions)
        for (const [sceneId, { mark, at }] of Object.entries(play.scenes ?? {})) {
            const node = mark === "done" ? nodes.get(sceneId) : undefined
            for (const entryId of node ? entriesOf(node) : []) found.push({ key: `play:${play._id}:${sceneId}:${entryId}`, source: "play", entryId, reason: node!.title, when: new Date(at).toISOString(), at })
        }
    const order = (row: Row) => row.draft.timeline?.order ?? Infinity
    const time = (row: Row) => row.createdAt.getTime()
    for (const row of [...happened].sort((a, b) => (order(a) === order(b) ? time(a) - time(b) : order(a) - order(b))))
        for (const entryId of row.draft.refs ?? []) found.push({ key: `entry:${row._id}:${entryId}`, source: "entry", entryId, reason: row.draft.title, when: row.draft.timeline?.label ?? "", at: time(row) })
    const locations = await JournalEntries.find({ campaignId, deletedAt: null, kind: "location", _id: { $in: [...new Set(found.map((item) => item.entryId))] } }).select({ "draft.title": 1 }).lean<Row[]>()
    const titles = new Map(locations.map((row) => [String(row._id), row.draft.title]))
    const keys = new Set<string>()
    return found
        .filter(({ key, entryId }) => titles.has(entryId) && !known.has(key) && !keys.has(key) && keys.add(key))
        .slice(0, L.suggestions)
        .map(({ at: _, ...item }) => ({ ...item, title: titles.get(item.entryId)! }))
}
