import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { ATLAS_LIMITS as L } from "../../atlas/constants"
import { keepTraces } from "../../atlas/journeys"
import type { JourneyChanges, JourneyInput, JourneyStop, JourneyTrace } from "../../atlas/schema"
import type { AtlasSuggestionDto } from "../../atlas/types"
import { AtlasJourneys, type AtlasJourneyDoc } from "../../models/atlas"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { plays, type PlayDoc } from "../../models/plays"
import { sessionVersions } from "../../models/session-prep"
import type { JournalViewer } from "../journal/visibility"
import type { Master } from "../materials/access"
import { assemblies } from "../../models/atlas-assembly"
import { loadPlan } from "./assembly/context"
import { plannedStops } from "./assembly/itinerary"
import { auditAtlas } from "./realtime"
import { atlasConflict, atlasTransaction, badReference, checkVisibility, limited, requireEntries, requireInside, requireNode, same, type Announced, type Written } from "./store"

/** Rotas percorridas e itinerários planejados (DND-140). Nenhuma parada entra sozinha: citar um lugar não prova que o grupo foi até ele. */

const missingJourney = () => new DomainError(404, "Esta rota não existe mais.", "JOURNEY_NOT_FOUND")

async function finish(viewer: JournalViewer, result: Written & Announced, acao: "CRIAR" | "ATUALIZAR" | "EXCLUIR", action: string, extra: Record<string, unknown> = {}) {
    if (result.changed) {
        await auditAtlas(viewer.userId, "ViagemAtlas", result.id, acao, { campaignId: viewer.campaignId, action, revision: result.revision, ...extra })
        await result.announce()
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
        return { viewer, id: String(journey!._id), revision: 1, changed: true }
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
        // Uma parada do roteiro que o mestre tirou não volta como sugestão.
        const kept = new Set(stops.map((stop) => stop.source.key))
        const dropped = journey.stops.flatMap(({ source }) => (source.kind === "plan" && !kept.has(source.key) ? [source.key] : []))
        const dismissed = [...new Set([...(changes.dismissed ?? journey.dismissed), ...dropped])].slice(-L.dismissed)
        const visibility = changes.visibility ? await checkVisibility(campaignId, changes.visibility, session) : journey.visibility
        await AtlasJourneys.updateOne({ _id: id }, { $set: { ...changes, stops, traces, dismissed, visibility, updatedBy: userId, lastOperation: operation }, $inc: { revision: 1 } }, { session })
        return { viewer, id, revision: revision + 1, changed: true }
    })
    return finish(viewer, result, "ATUALIZAR", "mudar-rota", { fields: Object.keys(changes) })
}

export async function removeJourney(master: Master, id: string, revision: number) {
    const { viewer, ...result } = await atlasTransaction(master.campaignId, master.userId, async (viewer, session) => {
        const journey = await AtlasJourneys.findOne({ campaignId: viewer.campaignId, _id: id }).session(session).lean<AtlasJourneyDoc>()
        if (!journey) return { viewer, id, revision, changed: false }
        if (journey.revision !== revision) throw atlasConflict()
        await AtlasJourneys.deleteOne({ _id: id }, { session })
        return { viewer, id, revision, changed: true }
    })
    return finish(viewer, result, "EXCLUIR", "apagar-rota")
}

type Row = Pick<JournalEntryDoc, "_id" | "draft" | "createdAt">
/** O roteiro que a partida usava quando a marca foi feita. O plano de agora pode já ter outro local, ou nem ter a cena. */
const scriptAt = (play: PlayDoc, at: number) => play.versions.findLast((row) => row.at <= at)?.version ?? null
const scriptKey = (sessionId: string, version: number) => `${sessionId}:${version}`
/**
 * Paradas que a história sugere: os locais das cenas concluídas no Escudo do Mestre e os dos acontecimentos marcados "Já aconteceu",
 * na ordem em que se deram. As que a rota já tem, ou que o mestre dispensou, não voltam.
 */
export async function suggestStops(campaignId: string, journeyId: string | null): Promise<AtlasSuggestionDto[]> {
    const journey = journeyId ? await AtlasJourneys.findOne({ campaignId, _id: journeyId }).lean<AtlasJourneyDoc>() : null
    if (journeyId && !journey) throw missingJourney()
    const known = new Set([...(journey?.dismissed ?? []), ...(journey?.stops ?? []).flatMap((stop) => stop.source.key || [])])
    if (journey?.kind === "planned") return plannedSuggestions(campaignId, journey, known)
    const [sessions, happened] = await Promise.all([
        plays().find({ campaignId }).sort({ startedAt: 1 }).toArray(),
        JournalEntries.find({ campaignId, deletedAt: null, happened: true, kind: { $in: ["chapter", "event"] } }).select({ "draft.title": 1, "draft.refs": 1, "draft.timeline": 1, createdAt: 1 }).lean<Row[]>(),
    ])
    const done = sessions.flatMap((play) =>
        Object.entries(play.scenes ?? {}).flatMap(([sceneId, { mark, at }]) => {
            // Sem sessão do plano (DND-132), não há roteiro de onde tirar os lugares da cena.
            const version = mark === "done" && play.sessionId !== null ? scriptAt(play, at) : null
            return version === null ? [] : [{ play, sessionId: play.sessionId!, sceneId, at, version }]
        }),
    )
    const scripts = done.length
        ? await sessionVersions()
              .find({ campaignId, sessionId: { $in: [...new Set(done.map(({ sessionId }) => sessionId))] }, version: { $in: [...new Set(done.map(({ version }) => version))] } }, { projection: { sessionId: 1, version: 1, "scenes.id": 1, "scenes.title": 1, "scenes.involved": 1 } })
              .toArray()
        : []
    const scenesOf = new Map(scripts.map((row) => [scriptKey(row.sessionId, row.version), row.scenes]))
    const found: { key: string; source: "entry" | "play"; entryId: string; reason: string; when: string; at: number }[] = []
    for (const { play, sessionId, sceneId, at, version } of done) {
        const scene = scenesOf.get(scriptKey(sessionId, version))?.find((row) => row.id === sceneId)
        for (const entryId of scene?.involved ?? []) found.push({ key: `play:${play._id}:${sceneId}:${entryId}`, source: "play", entryId, reason: scene!.title, when: new Date(at).toISOString(), at })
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

/** Num itinerário que o mestre já mudou, as paradas novas do roteiro só são sugeridas (DND-155). */
async function plannedSuggestions(campaignId: string, journey: AtlasJourneyDoc, known: ReadonlySet<string>): Promise<AtlasSuggestionDto[]> {
    const [plan, rows, assembly] = await Promise.all([
        loadPlan(campaignId),
        JournalEntries.find({ campaignId, deletedAt: null, kind: "location" }).select({ "draft.title": 1 }).lean<Row[]>(),
        assemblies().findOne({ _id: campaignId }, { projection: { scenes: 1 } }),
    ])
    const titles = new Map(rows.map((row) => [String(row._id), row.draft.title]))
    const stopped = new Set(journey.stops.map((stop) => stop.entryId))
    const sceneAt = new Map((assembly?.scenes ?? []).flatMap((scene) => (scene.entryId ? [[scene.id, scene.entryId] as const] : [])))
    return plannedStops(plan, (id) => titles.has(id), sceneAt)
        .filter(({ key, entryId }) => !known.has(key) && !stopped.has(entryId))
        .slice(0, L.suggestions)
        .map(({ key, entryId, reason }) => ({ key, source: "plan", entryId, title: titles.get(entryId)!, reason, when: "" }))
}
