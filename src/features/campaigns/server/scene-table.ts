import { randomUUID } from "node:crypto"
import { isDeepStrictEqual as same } from "node:util"
import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import type { Graph } from "../barriers/schema"
import { Barriers, type BarrierRow } from "../models/barriers"
import { Transitions } from "../models/floors"
import { MapVersions } from "../models/maps"
import type { Scenes } from "../models/scenes"
import { Changes, TableOps, type Scope } from "../models/table-operations"
import { Tokens, TokenOps } from "../models/tokens"
import { missing, type requireCampaignOwner } from "./access"
import { changed as stale, checked, loadBarriers, sceneBarriers } from "./barrier-scenes"
import type { CurrentCast } from "./cast/sync"
import { reservedTokens } from "./encounters/reserved"
import { requireExposed } from "./exposure"
import { advance, floorAt, floorsOf, sequenceOf, type Floor } from "./floors/access"
import { retire, tableStack } from "./table-history"
import { sceneTokens } from "./token-scenes"

/**
 * Gravação da cena que está na mesa (DND-159). O que o mestre salva vale na hora, na mesma transação que atualiza a cena, as paredes em
 * jogo e a entrada da mesa. Nada aqui lê um rascunho guardado, menos `applyPending`, que só roda quando o mestre pede.
 */

type Campaign = Awaited<ReturnType<typeof requireCampaignOwner>>
type Scene = InstanceType<typeof Scenes>
export type Confirmation = { confirmed?: boolean; publication?: string | null }

/** Quem gravaria um rascunho numa cena que já está na mesa: a janela relê a cena e continua com o que estava digitado. */
export const sceneOnTable = () =>
    new DomainError(409, "Esta cena está na mesa, e o que você salvar aparece para o grupo. Confira a cena e salve de novo.", "SCENE_ON_TABLE")
export const mapPending = () =>
    new DomainError(409, "Esta cena guarda outro mapa que ainda não foi para a mesa. Resolva “Alterações fora da mesa” em Cenas antes de continuar.", "SCENE_MAP_PENDING")

type Linked = { mapId: string; mapVersionId: string }
/** A cena guarda um mapa diferente do que está em jogo, de antes de salvar valer na hora. */
export const holdsAnotherMap = (entry: Linked, scene: Linked, row?: Pick<BarrierRow, "baseMap">) =>
    !!row?.baseMap || entry.mapId !== scene.mapId || entry.mapVersionId !== scene.mapVersionId

/** Recusa mexer no mapa ou no nome da cena em jogo enquanto houver outro mapa guardado: salvar o levaria junto. */
export async function requireSettledMap(campaign: Campaign, scene: Scene, session: ClientSession) {
    const sceneId = String(scene._id),
        entry = floorAt(campaign, sceneId)
    if (entry && holdsAnotherMap(entry, scene, await loadBarriers({ campaignId: String(campaign._id), sceneId }, session))) throw mapPending()
}

/** A geometria que o editor da cena mostra: a que está em jogo, se ela está na mesa, ou a preparação. */
export async function editedGeometry(campaign: Pick<Campaign, "table">, scope: { campaignId: string; sceneId: string }, session?: ClientSession): Promise<{ graph: Graph; stamp: string; onTable: boolean }> {
    const row = await loadBarriers(scope, session)
    return floorAt(campaign, scope.sceneId) ? { graph: row.live, stamp: row.stamp, onTable: true } : { graph: row.draft ?? row.live, stamp: row.draftStamp ?? row.stamp, onTable: false }
}

/** Encerra o que valia só para a versão anterior da mesa. */
export async function closeTable(campaignId: string, floors: readonly Pick<Floor, "sceneId">[], version: number, actor: string, session: ClientSession) {
    for (const { sceneId } of floors) await retire({ campaignId, sceneId, version }, session)
    await Transitions.updateMany({ campaignId, status: "pending" }, { $set: { status: "cancelled", closedBy: actor, closedAt: new Date() } }, { session })
}

/**
 * Leva o nome e o mapa da cena para a entrada dela na mesa. A versão da mesa só avança quando o mapa ou a grade mudam, porque aí as
 * coordenadas deixam de ser comparáveis; quem chama grava a campanha. Uma imagem "Só mestre" que não estava à vista pede confirmação.
 * `link`: o que vai para a mesa, quando não é tudo o que a cena guarda.
 */
export async function putOnTable(campaign: Campaign, scene: Scene, actor: string, seen: Confirmation, session: ClientSession, link: Pick<Floor, "mapId" | "mapVersionId" | "grid" | "name"> = scene): Promise<boolean> {
    const campaignId = String(campaign._id),
        sceneId = String(scene._id),
        table = campaign.table,
        entry = floorAt(campaign, sceneId)
    if (!table || !entry) throw missing()
    const { mapId, mapVersionId, grid, name } = link
    const remapped = entry.mapVersionId !== mapVersionId,
        moved = remapped || entry.mapId !== mapId || !same(entry.grid, grid)
    if (remapped) {
        const versions = await MapVersions.find({ campaignId, _id: { $in: [entry.mapVersionId, mapVersionId] } }).select("assetId").session(session).lean()
        // A mesma imagem com outra grade já está à vista dos jogadores.
        if (new Set(versions.map((v) => v.assetId)).size !== 1 || versions.length < 2) await requireExposed(campaignId, [{ sceneId, mapVersionId }], seen, session)
    }
    if (moved) {
        await closeTable(campaignId, floorsOf(campaign), table.version, actor, session)
        table.version++
    }
    const next = { mapId, mapVersionId, grid, name, sceneRevision: scene.revision, ...(remapped ? { imageRevision: table.version } : {}) }
    if (table.activeScene?.sceneId === sceneId) Object.assign(table.activeScene, next)
    for (const floor of table.floors ?? []) if (floor.sceneId === sceneId) Object.assign(floor, next)
    campaign.markModified("table")
    return moved
}

/**
 * Grava paredes, portas e luz direto na cena da mesa, com um passo de desfazer quando as coordenadas continuam valendo. `remap`: quem chama
 * trocou o mapa da cena e o leva junto. Sem ele, o mapa em jogo fica, e o nome fica sempre: o que a cena guarda de diferente não vai junto.
 */
export async function writeLiveBarrier({
    campaign,
    scene,
    who,
    stamp,
    graph,
    operation,
    signature,
    session,
    remap = false,
    ...seen
}: Confirmation & {
    remap?: boolean
    campaign: Campaign
    scene: Scene
    who: Omit<Scope, "version">
    stamp: string
    graph: Graph
    operation: string
    signature: string
    session: ClientSession
}): Promise<{ stamp: string; moved: boolean }> {
    const { campaignId, sceneId, actor } = who,
        scope = { campaignId, sceneId }
    const { live: before, stamp: current } = await loadBarriers(scope, session)
    if (stamp !== current) throw stale()
    advance(campaign, sceneId)
    const sequence = sequenceOf(campaign, sceneId)
    scene.revision++
    scene.updatedBy = actor
    const entry = floorAt(campaign, sceneId)
    if (!entry) throw missing()
    const { mapId, mapVersionId, grid } = remap ? scene : entry
    const moved = await putOnTable(campaign, scene, actor, seen, session, { mapId, mapVersionId, grid, name: entry.name })
    const version = campaign.table!.version
    const after = checked(structuredClone({ ...graph, ambient: before.ambient }), before, sequence)
    const changed = !same(before, after),
        next = changed || moved ? randomUUID() : current
    if (changed || moved) await Barriers.updateOne(scope, { $set: { live: after, stamp: next } }, { session, upsert: true })
    const table = { ...who, version },
        undoable = changed && !moved
    if (undoable) {
        const { rows } = await tableStack(table, session)
        const old = [...rows.filter((r) => r.state === "redo"), ...rows.filter((r) => r.state === "undo").slice(49)]
        if (old.length) await retire({ ...scope, operation: { $in: old.map((r) => r.operation) } }, session)
        await new Changes({ ...scope, version, operation, barrier: { before, after } }).save({ session })
    }
    await new TableOps({ ...table, operation, sequence, signature, accessVersion: campaign.accessVersion, kind: "barriers", state: undoable ? "undo" : "done", revision: sequence }).save({ session })
    await scene.save({ session })
    await campaign.save({ session, timestamps: false })
    await (await import("./exploration")).exploreActive(campaignId, floorAt(campaign, sceneId), session)
    return { stamp: next, moved }
}

/** Promove o que ficou guardado numa cena da mesa, por pedido do mestre. Quem chama já avançou a campanha e grava a cena e ela. */
export async function applyPending(campaign: Campaign, scene: Scene, actor: string, seen: Confirmation, session: ClientSession, readCast?: CurrentCast) {
    const campaignId = String(campaign._id),
        sceneId = String(scene._id),
        sequence = sequenceOf(campaign, sceneId)
    await sceneTokens(campaignId, sceneId, "activate", sceneId, sequence, session, true, readCast)
    await sceneBarriers({ campaignId, sceneId }, "activate", sceneId, session, sequence)
    scene.tokenRevision = sequence
    return putOnTable(campaign, scene, actor, seen, session)
}

/** Joga fora o que ficou guardado numa cena da mesa. O que um encontro reserva continua na preparação dele. */
export async function discardPending(campaign: Campaign, scene: Scene, session: ClientSession, readCast?: CurrentCast) {
    const campaignId = String(campaign._id),
        sceneId = String(scene._id),
        scope = { campaignId, sceneId },
        entry = floorAt(campaign, sceneId)
    if (!entry) throw missing()
    const rows = await Tokens.find({ ...scope, draft: { $exists: true } }).session(session).lean()
    const reserved = rows.length ? await reservedTokens(campaignId, sceneId, session, readCast) : () => false
    const gone = rows.filter((row) => row.live || !reserved(row.draft ?? null, false)).map((row) => row._id)
    if (gone.length) await Tokens.updateMany({ _id: { $in: gone } }, { $unset: { draft: 1, base: 1 } }, { session })
    await TokenOps.updateMany({ ...scope, draft: true, state: { $ne: "done" } }, { $set: { state: "done", changes: [] } }, { session })
    await Barriers.updateOne(scope, { $unset: { draft: 1, base: 1, baseMap: 1, draftStamp: 1 } }, { session })
    await retire({ ...scope, version: -1 }, session)
    scene.set({ name: entry.name ?? scene.name, mapId: entry.mapId, mapVersionId: entry.mapVersionId, grid: entry.grid })
}
