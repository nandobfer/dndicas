import type { ClientSession } from "mongoose"
import { at, diff, length } from "../../barriers/geometry"
import { geometryText } from "../../barriers/review"
import type { Graph, Segment } from "../../barriers/schema"
import { regions } from "../../battlemaps/contours"
import { isFree, type Plan } from "../../battlemaps/plan-v2"
import type { Draft } from "../../battlemaps/schema"
import { worldToGrid, type Point } from "../../maps/geometry"
import { CampaignModel } from "../../models"
import { Versions } from "../../models/battlemaps"
import { MapAssets, MapVersions } from "../../models/maps"
import { Scenes } from "../../models/scenes"
import { objectId } from "../../scenes/schema"
import { missing } from "../access"
import { cut } from "../chapters/context"
import { planDocOf } from "../chapters/round"
import { floorAt } from "../floors/access"
import { sha256 } from "../materials/job"
import { contentOf } from "../plan/plan"
import { sceneText } from "../scene-prep/describe"
import { editedGeometry } from "../scene-table"
import { contextText } from "./prompt"

/** `context`: a planta e o roteiro como vão no pedido. `signature` cobre tudo o que a IA analisa. */
export type ReviewScene = { graph: Graph; stamp: string; mapVersionId: string; onTable: boolean; plan: KnownPlan | null; context: string; signature: string }

export const signatureOf = (mapVersionId: string, graph: Graph, context: string) => sha256(JSON.stringify([geometryText(mapVersionId, graph), context]))

/** A cena como o mestre a edita: na mesa, as paredes e o mapa em jogo, nunca um mapa guardado para depois. */
export async function reviewScene(campaignId: string, sceneId: string, session?: ClientSession): Promise<ReviewScene> {
    if (!objectId.safeParse(sceneId).success) throw missing()
    const scene = await Scenes.findOne({ _id: sceneId, campaignId }).select("mapVersionId").session(session ?? null).lean()
    const campaign = await CampaignModel.findById(campaignId).select("ownerId table").session(session ?? null).lean()
    if (!scene || !campaign) throw missing()
    const { graph, stamp, onTable } = await editedGeometry(campaign, { campaignId, sceneId }, session)
    const mapVersionId = floorAt(campaign, sceneId)?.mapVersionId ?? scene.mapVersionId
    const plan = await knownPlan(campaignId, campaign.ownerId, mapVersionId, session)
    const context = contextText(plan, await linkedScript(campaignId, sceneId, session))
    return { graph, stamp, mapVersionId, onTable, plan, context, signature: signatureOf(mapVersionId, graph, context) }
}

async function findArt(campaignId: string, mapVersionId: string, session?: ClientSession) {
    const version = await MapVersions.findOne({ campaignId, _id: mapVersionId }).select("assetId").session(session ?? null).lean()
    const asset = version && (await MapAssets.findOne({ campaignId, _id: version.assetId, state: "ready" }).select("storageKey width height origin.kept").session(session ?? null).lean())
    return asset ? { key: asset.storageKey, width: asset.width, height: asset.height, assetId: version.assetId, kept: asset.origin?.kept } : null
}
/** Arte do mapa. Num mapa em vídeo, `storageKey` é a imagem estática. */
export async function mapArt(campaignId: string, mapVersionId: string) {
    const art = await findArt(campaignId, mapVersionId)
    if (!art) throw missing()
    return art
}

export type KnownPlan = Pick<Draft, "settings" | "grid"> & { plan: Plan }
/** A planta salva pelo battlemap para este mapa, se houver. Só ajuda a IA e a conferência: a geometria que vale é a da cena. */
async function knownPlan(campaignId: string, owner: string, mapVersionId: string, session?: ClientSession): Promise<KnownPlan | null> {
    const art = await findArt(campaignId, mapVersionId, session)
    if (!art) return null
    if (art.kept && art.kept !== mapVersionId) return knownPlan(campaignId, owner, art.kept, session)
    const row = await Versions.findOne({ campaignId, owner, "data.versionId": mapVersionId, "data.lastSaved.asset": art.assetId })
        .sort({ "data.savedAt": -1, createdAt: -1 })
        .select("data.settings data.grid data.lastSaved.plan")
        .session(session ?? null)
        .lean()
    const plan = row?.data.lastSaved?.plan
    return plan ? { plan, settings: row.data.settings, grid: row.data.grid } : null
}

const SCRIPT = 8000
/** O lugar como o roteiro o descreve agora, em cada cena que usa esta na mesa. Vale também para um mapa importado, sem planta. */
async function linkedScript(campaignId: string, sceneId: string, session?: ClientSession): Promise<string> {
    const content = contentOf(await planDocOf(campaignId, session))
    const sessions = new Set(content.nodes.flatMap((node) => (node.kind === "session" ? [node.id] : [])))
    const places = content.nodes.flatMap((node) => (node.kind === "scene" && node.sceneId === sceneId && node.parentId && sessions.has(node.parentId) ? [{ node, sessionId: node.parentId }] : []))
    const texts: string[] = []
    // Uma leitura por vez: a aplicação lê dentro da transação dela.
    for (const place of places) texts.push(await sceneText(campaignId, place, session))
    return cut(texts.join("\n\n"), SCRIPT)
}

/** Diz se a planta tem um cômodo em que se entra encostado no trecho. */
export function besideRoom({ plan, settings, grid }: KnownPlan): (line: Segment) => boolean {
    const area = isFree(plan) ? regions(plan, settings.columns, settings.rows) : null
    const inside = (p: Point) => (area ? area.zone(p) >= 0 : !isFree(plan) && plan.rooms.some((r) => p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h))
    return (line) => {
        const cells = { a: worldToGrid(grid, line.a), b: worldToGrid(grid, line.b) },
            along = diff(cells.b, cells.a),
            size = length(along) || 1,
            side = { x: (-along.y / size) * 0.3, y: (along.x / size) * 0.3 }
        return [0.25, 0.5, 0.75].some((t) => {
            const p = at(cells, t)
            return inside({ x: p.x + side.x, y: p.y + side.y }) || inside({ x: p.x - side.x, y: p.y - side.y })
        })
    }
}
