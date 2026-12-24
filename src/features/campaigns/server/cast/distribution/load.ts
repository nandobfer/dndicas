import type { ClientSession } from "mongoose"
import { isLived } from "../../../chapters/sessions"
import { tokenSide } from "../../../cast/token-size"
import type { Reason } from "../../../cast/distribution/constants"
import { arrangeScene, type ScenePlan, type SceneToken } from "../../../cast/distribution/reconcile"
import { resolveOccurrences, shareTokens, type EncounterRow, type ScriptScene } from "../../../cast/distribution/resolve"
import { emptyRecord, type Occurrence, type OccurrenceRecord } from "../../../cast/distribution/types"
import { footprint } from "../../../encounters/placement"
import { CampaignModel } from "../../../models"
import type { CastMemberDoc } from "../../../models/cast"
import { occurrences as occurrenceDocs } from "../../../models/cast-distribution"
import { encounters } from "../../../models/encounters"
import { MapVersions } from "../../../models/maps"
import { plays } from "../../../models/plays"
import { Npcs } from "../../../models/preparation"
import { scenePreps } from "../../../models/scene-prep"
import { Scenes } from "../../../models/scenes"
import { Tokens, type Row } from "../../../models/tokens"
import type { PlanContent, PlanNode } from "../../../plan/types"
import type { Grid } from "../../../maps/schema"
import type { Token } from "../../../tokens/schema"
import { planDocOf } from "../../chapters/round"
import { mapKeyOf } from "../../encounters/load"
import { floorsOf } from "../../floors/access"
import { contentOf } from "../../plan/plan"
import { livedEntries } from "../../plan/facts"
import { isPlayed } from "../../session-prep/access"
import { scenesOf } from "../../session-prep/blocks"
import { prepared } from "../../token-scenes"
import { currentCast } from "../sync"
import { loadAssets, loadGround, type Ground, type SceneMap } from "./terrain"

/**
 * Junta roteiro, elenco, encontros e cenas de uma sessão (DND-157), tudo na mesma transação: o que se decide vale para o que está gravado
 * naquele instante. A mesma leitura serve à tela, à distribuição e à IA.
 */

export interface TableScene extends SceneMap {
    name: string
    revision: number
    mapId: string
    mapKey: string
    /** Está na mesa agora. */
    live: boolean
    /** Por que a distribuição sozinha não mexe nela. */
    blocked: Extract<Reason, "open" | "playing" | "played"> | null
}
export interface Distribution {
    campaignId: string
    sessionId: string
    ownerId: string
    content: PlanContent
    members: CastMemberDoc[]
    /** Cenas do roteiro, na ordem. */
    places: PlanNode[]
    encounters: EncounterRow[]
    scenes: Map<string, TableScene>
    occurrences: Occurrence[]
    records: Map<string, OccurrenceRecord>
}

/** Nulo: a sessão saiu do plano. */
export async function loadDistribution(campaignId: string, sessionId: string, session: ClientSession): Promise<Distribution | null> {
    const content = contentOf(await planDocOf(campaignId, session))
    if (!content.nodes.some((node) => node.id === sessionId && node.kind === "session")) return null
    const campaign = await CampaignModel.findById(campaignId).select("ownerId table").session(session).lean()
    if (!campaign) return null
    const members = await currentCast(campaignId, session)([sessionId], content)
    const places = scenesOf(content, sessionId)
    const blockIds = [...new Set(members.flatMap((doc) => doc.places.flatMap((place) => (place.kind === "encounter" ? [place.blockId] : []))))]
    const fights = (await encounters().find({ campaignId, _id: { $in: blockIds } }, { session }).toArray()).map(({ _id, ...row }): EncounterRow => ({ ...row, id: _id }))
    const kinds = new Map((await scenePreps().find({ campaignId, _id: { $in: places.map((node) => node.id) } }, { session, projection: { kind: 1 } }).toArray()).map((row) => [row._id, row.kind]))
    const script = places.map((node): ScriptScene => ({ id: node.id, sceneId: node.sceneId, kind: kinds.get(node.id) ?? null }))
    const docs = await occurrenceDocs().find({ campaignId, sessionId }, { session }).toArray()
    const records = new Map(docs.map(({ _id, decision, proposal, placed }) => [_id, { key: _id, decision, proposal, placed }]))

    // As cenas de antes também contam: quem saiu delas sai do mapa.
    const ids = [...new Set([...script.flatMap((row) => row.sceneId ?? []), ...fights.flatMap((row) => row.sceneId ?? []), ...docs.flatMap((row) => row.placed.map((item) => item.sceneId))])]
    const rows = await Scenes.find({ campaignId, _id: { $in: ids } }).session(session).lean()
    const versions = await MapVersions.find({ campaignId, _id: { $in: rows.map((row) => row.mapVersionId) } }).select("assetId").session(session).lean()
    const assets = await loadAssets(campaignId, versions, session)
    const floors = new Set(floorsOf(campaign).map((row) => row.sceneId))
    const lived = await livedEntries(campaignId, content, session)
    const play = await plays().findOne({ campaignId, status: "open" }, { session, projection: { sessionId: 1 } })
    const over = isLived(content, sessionId, lived)
    const scenes = new Map(
        rows.flatMap((row) => {
            const id = String(row._id), asset = assets.get(row.mapVersionId)
            if (!asset) return []
            const live = floors.has(id)
            const linked = script.filter((place) => place.sceneId === id)
            const played = over || (linked.length > 0 && linked.every((place) => isPlayed(content, place.id, lived)))
            const blocked = play && (live || play.sessionId === sessionId) ? "playing" : played ? "played" : live ? "open" : null
            return [[id, { sceneId: id, name: row.name, revision: row.revision, mapId: row.mapId, versionId: row.mapVersionId, mapKey: mapKeyOf(id, row.mapVersionId, row.grid), grid: row.grid, live, blocked, ...asset } satisfies TableScene] as const]
        }),
    )

    const npcIds = members.flatMap((doc) => doc.slots.flatMap((slot) => slot.npcId ?? []))
    const sheets = new Map(
        (await Npcs.find({ campaignId, active: true, _id: { $in: npcIds } }).select("statBlock.name statBlock.size").session(session).lean()).map((row) => {
            const { name, size } = (row.statBlock ?? {}) as { name?: string; size?: string }
            return [String(row._id), { name: name ?? "", side: tokenSide(size) }]
        }),
    )
    const occurrences = resolveOccurrences({ members, scenes: script, encounters: fights, sheets, maps: new Map([...scenes].map(([id, scene]) => [id, scene.mapKey])) })
    return { campaignId, sessionId, ownerId: campaign.ownerId, content, members, places, encounters: fights, scenes, occurrences, records }
}

export interface SceneBoard {
    scene: TableScene
    rows: Row[]
    tokens: SceneToken[]
    ground: Ground
}
export async function loadBoard(state: Distribution, sceneId: string, session: ClientSession): Promise<SceneBoard | null> {
    const scene = state.scenes.get(sceneId)
    if (!scene) return null
    const { campaignId, ownerId } = state
    const rows = await Tokens.find({ campaignId, sceneId }).select("id live base draft").sort({ _id: 1 }).session(session).lean<Row[]>()
    const tokens = rows.map((row): SceneToken => {
        const { value, conflict } = prepared(row)
        return { id: row.id, live: !!row.live, value, conflict, sheet: row.live?.kind === "npc" ? row.live.npcId : null }
    })
    const areas = state.encounters.filter((row) => row.sceneId === sceneId && row.mapKey === scene.mapKey).flatMap((row) => row.areas)
    return { scene, rows, tokens, ground: await loadGround(campaignId, ownerId, scene, areas, session) }
}

export const sideIn = (grid: Pick<Grid, "rotation">) => (token: Token) => {
    const { width, height } = footprint(token, grid)
    return Math.max(width, height)
}
export interface PlanOptions {
    /** O mestre pediu nesta cena: vale mesmo aberta na mesa. */
    direct?: boolean
    renew?: ReadonlySet<string>
    /** Só esta ocorrência, e quem divide o token com ela: os outros ficam como estão. */
    only?: string
    newId: () => string
}
export function planScene(state: Distribution, { scene, tokens, ground }: SceneBoard, { direct = false, renew, only, newId }: PlanOptions): ScenePlan {
    const group = only === undefined ? state.occurrences : (shareTokens(state.occurrences).find((rows) => rows.some((row) => row.key === only)) ?? [])
    const keys = new Set(group.map((row) => row.key))
    return arrangeScene({
        sceneId: scene.sceneId,
        survey: ground.survey,
        tokens,
        occurrences: group,
        records: only === undefined ? state.records : new Map([...state.records].filter(([key]) => keys.has(key))),
        blocked: direct && scene.blocked === "open" ? null : scene.blocked,
        renew,
        newId,
        sideOf: sideIn(scene.grid),
    })
}
export const recordOf = (state: Pick<Distribution, "records">, key: string) => state.records.get(key) ?? emptyRecord(key)
/** Cenas da mesa que esta sessão usa ou já usou. */
export const sceneIdsOf = (state: Distribution) => [...state.scenes.keys()]
