import type { ClientSession } from "mongoose"
import { spatialIndex } from "../../../barriers/collision"
import { resolveBlockingSegments } from "../../../barriers/geometry"
import type { Graph } from "../../../barriers/schema"
import type { Content, Draft } from "../../../battlemaps/schema"
import { surveyTerrain, type Survey, type Terrain } from "../../../cast/distribution/spots"
import type { Area } from "../../../encounters/schema"
import type { Dimensions, Grid } from "../../../maps/schema"
import { Versions } from "../../../models/battlemaps"
import { MapAssets } from "../../../models/maps"
import { loadBarriers } from "../../barrier-scenes"
import { sha256 } from "../../materials/job"

/** O que se sabe do mapa de uma cena: paredes da preparação, planta salva do battlemap e áreas marcadas nos encontros (DND-157). */

type Saved = Pick<Draft, "grid" | "settings"> & { lastSaved: Pick<Content, "plan" | "asset"> }

/** Planta do último Salvar mapa desta versão. Só do mestre: ela inclui passagens secretas. */
async function savedPlan(campaignId: string, owner: string, mapVersionId: string, asset: { id: string; kept?: string }, session: ClientSession): Promise<Terrain["plan"]> {
    // Versão em que só se cobriu uma área da imagem: a planta é a da versão de origem.
    const versionId = asset.kept ?? mapVersionId
    const row = await Versions.findOne({ campaignId, owner, "data.versionId": versionId, "data.lastSaved.plan": { $exists: true }, "data.savedAt": { $exists: true }, ...(asset.kept ? {} : { "data.lastSaved.asset": asset.id }) })
        .sort({ "data.savedAt": -1, createdAt: -1 })
        .select("data.grid data.settings.columns data.settings.rows data.lastSaved.plan")
        .session(session)
        .lean<{ data: Saved }>()
    const layout = row?.data.lastSaved.plan
    return layout ? { layout, grid: row.data.grid, columns: row.data.settings.columns, rows: row.data.settings.rows } : null
}

const index = (graph: Graph, open: boolean) => {
    const segments = resolveBlockingSegments({ ...graph, doors: open ? graph.doors.map((door) => ({ ...door, open: true, locked: false })) : [] })
    return segments.length ? spatialIndex(segments) : null
}

export interface SceneMap extends Dimensions {
    sceneId: string
    versionId: string
    grid: Grid
    asset: { id: string; kept?: string }
}
export interface Ground {
    survey: Survey | null
    plan: Terrain["plan"]
}
/** Conferir as casas de um mapa custa caro, e a tela pede isso a cada aviso: vale enquanto mapa, paredes, planta e áreas forem os mesmos. */
const surveys = new Map<string, Survey | null>()
function surveyed(key: string, terrain: () => Terrain) {
    const known = surveys.get(key)
    const survey = known === undefined ? surveyTerrain(terrain()) : known
    surveys.delete(key)
    surveys.set(key, survey)
    if (surveys.size > 24) surveys.delete(surveys.keys().next().value!)
    return survey
}

export async function loadGround(campaignId: string, owner: string, { sceneId, versionId, asset, ...map }: SceneMap, areas: readonly Area[], session: ClientSession): Promise<Ground> {
    const barriers = await loadBarriers({ campaignId, sceneId }, session)
    const graph = barriers.draft ?? barriers.live
    const plan = await savedPlan(campaignId, owner, versionId, asset, session)
    const key = sha256(JSON.stringify([map, graph.vertices, graph.walls, graph.doors, plan, areas]))
    return { plan, survey: surveyed(key, () => ({ ...map, solid: index(graph, false), passable: index(graph, true), plan, areas })) }
}

/** Medidas e arte das versões de mapa pedidas. */
export async function loadAssets(campaignId: string, versions: readonly { _id: unknown; assetId: string }[], session: ClientSession) {
    const assets = await MapAssets.find({ campaignId, _id: { $in: versions.map((row) => row.assetId) } }).select("width height origin.kept").session(session).lean()
    const known = new Map(assets.map((row) => [String(row._id), row]))
    return new Map(
        versions.flatMap((version) => {
            const asset = known.get(version.assetId)
            return asset ? [[String(version._id), { width: asset.width, height: asset.height, asset: { id: version.assetId, ...(asset.origin?.kept ? { kept: asset.origin.kept } : {}) } }] as const] : []
        }),
    )
}
