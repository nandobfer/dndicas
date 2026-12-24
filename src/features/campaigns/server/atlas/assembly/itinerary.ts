import { randomUUID } from "node:crypto"
import { ATLAS_COLORS, ATLAS_LIMITS as L } from "../../../atlas/constants"
import { keepTraces } from "../../../atlas/journeys"
import type { JourneyStop } from "../../../atlas/schema"
import { AtlasJourneys, type AtlasJourneyDoc } from "../../../models/atlas"
import { JournalEntries } from "../../../models/journal"
import { placements } from "../../../models/atlas-assembly"
import { planTree } from "../../../plan/tree"
import type { PlanContent } from "../../../plan/types"
import { entriesOf } from "../../../plan/view"
import { auditAtlas } from "../realtime"
import { loadPlan } from "./context"
import { aiOperation } from "./decisions"
import { assemblyWrite, commit, type AssemblyJob } from "./job"

/** O itinerário que o roteiro propõe (DND-155), sem IA. A rota percorrida continua só com a partida e a confirmação do mestre. */

export interface PlannedStop {
    key: string
    entryId: string
    /** Título da cena, sessão ou capítulo de onde a parada saiu. */
    reason: string
}

/** Na ordem da história: os lugares de cada cena e, sem cena que cite um, os da sessão ou do capítulo. Seguidas no mesmo lugar são uma só. */
export function plannedStops(plan: Pick<PlanContent, "nodes">, isPlace: (entryId: string) => boolean, sceneAt: ReadonlyMap<string, string>): PlannedStop[] {
    const tree = planTree(plan)
    const own = new Map(tree.sequence.map((node) => {
        const cited = entriesOf(node).filter(isPlace)
        const guess = sceneAt.get(node.id)
        return [node.id, cited.length ? cited : guess && isPlace(guess) ? [guess] : []] as const
    }))
    const stops: PlannedStop[] = []
    for (const node of tree.sequence) {
        if (tree.subtreeOf(node.id).some((inner) => inner.id !== node.id && own.get(inner.id)!.length)) continue
        for (const entryId of own.get(node.id)!) if (stops.at(-1)?.entryId !== entryId) stops.push({ key: `plan:${node.id}:${entryId}`, entryId, reason: node.title })
    }
    return stops
}

export async function planItinerary(job: AssemblyJob) {
    const { _id: campaignId, ownerId, journey: last, scenes } = job.doc
    const saved = await assemblyWrite(job, async (viewer, session) => {
        const plan = await loadPlan(campaignId, session)
        const removed = new Set((await placements().find({ campaignId, removed: true }, { projection: { entryId: 1 }, session }).toArray()).map((row) => row.entryId))
        const places = new Set((await JournalEntries.find({ campaignId, deletedAt: null, kind: "location" }).select("_id").session(session).lean()).map((row) => String(row._id)))
        const planned = plannedStops(plan, (id) => places.has(id) && !removed.has(id), new Map(scenes.flatMap((scene) => (scene.entryId ? [[scene.id, scene.entryId] as const] : [])))).slice(0, L.stops)
        const journey = last ? await AtlasJourneys.findOne({ campaignId, _id: last.id }).session(session).lean<AtlasJourneyDoc>() : null
        // Apagado ou editado pelo mestre: daqui em diante só o painel sugere.
        if (last && journey?.revision !== last.revision) return null
        if (!journey && (!planned.length || (await AtlasJourneys.exists({ campaignId, kind: "planned" }).session(session)) || (await AtlasJourneys.countDocuments({ campaignId }).session(session)) >= L.journeys)) return null
        const ids = new Map(journey?.stops.map((stop) => [stop.source.key, stop.id]))
        const stops = planned.map(({ key, entryId }): JourneyStop => ({ id: ids.get(key) ?? randomUUID(), entryId, source: { kind: "plan", key } }))
        if (journey) {
            if (JSON.stringify(stops) === JSON.stringify(journey.stops)) return null
            const revision = journey.revision + 1
            await AtlasJourneys.updateOne({ _id: journey._id }, { $set: { stops, traces: keepTraces(journey.traces, stops) }, $inc: { revision: 1 } }, { session })
            const own = { id: String(journey._id), revision }
            await commit(job, { journey: own }, { session })
            return { created: false, stops: stops.length, journey: own }
        }
        const [created] = await AtlasJourneys.create([{ campaignId, visibility: { mode: "master", memberIds: [] }, createdBy: viewer.userId, updatedBy: viewer.userId, operation: aiOperation("itinerario"), kind: "planned", name: "Itinerário da campanha", color: ATLAS_COLORS[1], stops }], { session })
        const own = { id: String(created!._id), revision: 1 }
        await commit(job, { journey: own }, { session })
        return { created: true, stops: stops.length, journey: own }
    })
    if (!saved) return
    job.doc.journey = saved.journey
    await auditAtlas(ownerId, "ViagemAtlas", campaignId, saved.created ? "CRIAR" : "ATUALIZAR", { campaignId, action: "montar-ia", stops: saved.stops })
}
