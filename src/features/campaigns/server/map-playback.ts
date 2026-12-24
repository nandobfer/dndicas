import mongoose, { type ClientSession } from "mongoose"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { logger } from "@/lib/logger"
import { publishToChannels } from "@/lib/pusher/channels"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { CAMPAIGNS_PLAY_PERMISSION, CAMPAIGN_EVENTS } from "../constants"
import {
    applyPlayback,
    initialPlayback,
    playbackRequest,
    settlePlayback,
    type MapPlayback,
    type MapPlaybackView,
    type PlaybackRequest,
} from "../maps/playback"
import { MapPlaybacks, type MapPlaybackRow } from "../models/map-playback"
import { missing, requireCampaignMember, requireCampaignOwner } from "./access"
import { floorAt, requireFloor, wantedScene } from "./floors/access"
import { snapshot } from "./maps"
import { floorUsers } from "./table-realtime"
import { requirePlayable } from "./adventures/playable"

/** Pedidos lembrados por cena: cobre reenvios atrasados sem crescer com a sessão. */
const OPERATIONS = 40
type Campaign = Awaited<ReturnType<typeof requireCampaignOwner>>
type Actor = { userId: string; realUserId?: string }

const floorOf = (campaign: Campaign, sceneId: string) => {
    const scene = floorAt(campaign, sceneId)
    if (!scene) throw missing()
    return scene
}
/** Vídeo publicado na cena, com o estado gravado para esta versão do mapa. Sem vídeo, nada. */
async function load(campaign: Campaign, sceneId: string, session: ClientSession | null = null) {
    const campaignId = String(campaign._id),
        scene = floorOf(campaign, sceneId),
        { asset } = await snapshot(campaignId, scene.mapId, scene.mapVersionId, session)
    if (!asset.video?.durationMs) return
    const row = (await MapPlaybacks.findOne({ campaignId, sceneId }).session(session).lean()) as MapPlaybackRow | null,
        durationMs = asset.video.durationMs
    const state: MapPlayback =
        row?.mapVersionId === scene.mapVersionId
            ? {
                  status: row.status,
                  positionMs: row.positionMs,
                  startedAt: row.startedAt ?? null,
                  loop: row.loop,
                  revision: row.revision,
                  durationMs,
              }
            : // A revisão nunca volta: um pedido feito para o mapa anterior não vale para o novo.
              initialPlayback(durationMs, campaign.table?.publishedAt?.getTime() ?? 0, row?.revision)
    return { campaignId, scene, row, state }
}
const viewOf = (state: MapPlayback, sceneId: string, mapVersionId: string): MapPlaybackView => {
    const now = Date.now()
    return { ...settlePlayback(state, now), sceneId, mapVersionId, now }
}
export async function readPlayback(campaign: Campaign, sceneId: string) {
    const found = await load(campaign, sceneId)
    return found ? viewOf(found.state, sceneId, found.scene.mapVersionId) : null
}

/**
 * Confirma um comando do mestre. Não toca em `campaign.revision`: pausar o vídeo não pode invalidar um arraste nem a
 * projeção da mesa. O mesmo UUID devolve o estado atual sem aplicar de novo.
 */
export async function commitPlayback(id: string, actor: Actor, input: unknown) {
    if (actor.realUserId && actor.realUserId !== actor.userId)
        throw new DomainError(403, "Volte à sua conta para controlar o mapa.", "OWNER_ONLY")
    const request = playbackRequest.parse(input)
    const result = await mongoose.connection.transaction((session) => apply(id, actor.userId, request, session))
    const state = viewOf(result.state, request.sceneId, result.mapVersionId)
    if (result.stale) throw new DomainError(409, "O vídeo mudou em outra janela. Confira e tente novamente.", "PLAYBACK_STALE", { state })
    if (!result.repeated) void announcePlayback({ campaignId: result.campaignId, state })
    return { state }
}
async function apply(id: string, userId: string, { operation, sceneId, revision, cmd }: PlaybackRequest, session: ClientSession) {
    const campaign = await requireCampaignOwner(id, userId, session)
    requirePlayable(campaign)
    const found = await load(campaign, sceneId, session)
    if (!found) throw new DomainError(409, "O mapa desta cena não é um vídeo.", "PLAYBACK_STILL")
    const { campaignId, row, scene, state } = found,
        { mapVersionId } = scene,
        request = JSON.stringify([mapVersionId, cmd])
    const known = row?.operations.find((o) => o.id === operation)
    if (known) {
        if (known.cmd !== request) throw new DomainError(409, "Este pedido já foi usado por outro comando.", "PLAYBACK_OPERATION")
        return { campaignId, mapVersionId, state, repeated: true }
    }
    if (revision !== state.revision) return { campaignId, mapVersionId, state, stale: true }
    const { status, positionMs, startedAt, loop, ...next } = applyPlayback(state, cmd, Date.now())
    await MapPlaybacks.updateOne(
        { campaignId, sceneId },
        {
            $set: { mapVersionId, status, positionMs, startedAt, loop, revision: next.revision },
            $push: { operations: { $each: [{ id: operation, cmd: request }], $slice: -OPERATIONS } },
        },
        { session, upsert: true },
    )
    return { campaignId, mapVersionId, state: { status, positionMs, startedAt, loop, ...next } }
}

export type PlaybackNotice = { campaignId: string; state: MapPlaybackView }
type Listener = (notice: PlaybackNotice) => void
const hub = globalThis as typeof globalThis & { __playbackListeners?: Set<Listener> }
/** Cada sala entrega o aviso às próprias conexões. */
export const playbackListeners = (hub.__playbackListeners ??= new Set<Listener>())
/** Só o estado de reprodução é distribuído: o arquivo sai por HTTP, uma vez por aparelho. */
async function announcePlayback(notice: PlaybackNotice) {
    for (const listen of playbackListeners) listen(notice)
    const { campaignId, state } = notice
    try {
        const users = await floorUsers(campaignId, state.sceneId)
        await publishToChannels(users.map(campaignsUserChannel), CAMPAIGN_EVENTS.playback, {
            campaignId,
            sceneId: state.sceneId,
            revision: state.revision,
        })
    } catch (err) {
        logger.warn({ err, campaignId }, "Falha ao avisar os participantes sobre o vídeo do mapa")
    }
}

const reply = (data: unknown) => ok(data, { headers: { "Cache-Control": "private, no-store" } })
export const playbackRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    if (req.method === "POST") {
        const input = playbackRequest.safeParse(await req.json().catch(() => null))
        if (!input.success) throw new DomainError(400, "Confira os dados e tente novamente.")
        return reply(await commitPlayback(params.id, { userId: account.id, realUserId: account.realUserId }, input.data))
    }
    const { campaign, member } = await requireCampaignMember(params.id, account.id)
    requirePlayable(campaign)
    const { sceneId } = await requireFloor(campaign, member, wantedScene(req))
    return reply(await readPlayback(campaign, sceneId))
})
