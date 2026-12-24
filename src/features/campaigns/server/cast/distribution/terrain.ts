import type { ClientSession } from "mongoose"
import { spatialIndex } from "../../../barriers/collision"
import { resolveBlockingSegments } from "../../../barriers/geometry"
import type { Graph } from "../../../barriers/schema"
import type { Content, Draft } from "../../../battlemaps/schema"
import { surveyTerrain, type Survey, type Terrain } from "../../../cast/distribution/spots"
import type { Area } from "../../../encounters/schema"
import type { Point } from "../../../maps/geometry"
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
    /** Impressão de tudo o que decide onde dá para ficar: medidas, grade, paredes, portas, planta e áreas. */
    key: string
    /** O meio de cada porta e o estado dela. */
    doors: { at: Point; state: string }[]
}
/** Sem as revisões: publicar a cena não muda parede nenhuma. */
const shapeOf = ({ enabled, vertices, walls, doors }: Graph) => [enabled, vertices.map(({ id, x, y }) => [id, x, y]), walls.map(({ id, a, b }) => [id, a, b]), doors.map(({ id, wall, start, end, open, locked, secret }) => [id, wall, start, end, open, locked, secret])]
function doorsOf({ enabled, vertices, walls, doors }: Graph): Ground["doors"] {
    if (!enabled) return []
    const points = new Map(vertices.map((row) => [row.id, row]))
    return doors.flatMap((door) => {
        const wall = walls.find((row) => row.id === door.wall), a = points.get(wall?.a ?? ""), b = points.get(wall?.b ?? ""), t = (door.start + door.end) / 2
        return a && b ? [{ at: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, state: [door.open ? "aberta" : door.locked ? "trancada" : "fechada", door.secret && "secreta"].filter(Boolean).join(", ") }] : []
    })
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

export async function loadGround(campaignId: string, owner: string, { sceneId, versionId, asset, width, height, grid }: SceneMap, areas: readonly Area[], session: ClientSession): Promise<Ground> {
    const barriers = await loadBarriers({ campaignId, sceneId }, session)
    const graph = barriers.draft ?? barriers.live
    const plan = await savedPlan(campaignId, owner, versionId, asset, session)
    // Só o que muda as casas: a revisão da cena sobe a cada token gravado.
    const map = { width, height, grid }
    const key = sha256(JSON.stringify([map, shapeOf(graph), plan, areas]))
    return { plan, key, doors: doorsOf(graph), survey: surveyed(key, () => ({ ...map, solid: index(graph, false), passable: index(graph, true), plan, areas })) }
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
