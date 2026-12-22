import { publishToChannels } from "@/lib/pusher/channels"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { logger } from "@/lib/logger"
import { MemberModel } from "../../models"
import { CAMPAIGN_EVENTS } from "../../constants"
import type { SoundEffect, SoundView } from "../../sound/schema"

export type SoundNotice = { campaignId: string; view: (owner: boolean) => SoundView; effect?: SoundEffect }
/** Cada sala entrega o aviso às próprias conexões. */
type Listener = (notice: SoundNotice) => void
const hub = globalThis as typeof globalThis & { __soundListeners?: Set<Listener> }
export const soundListeners = (hub.__soundListeners ??= new Set<Listener>())

/**
 * Distribui uma mudança já gravada: às salas e, por Pusher, a todas as contas da campanha. Uma conexão na sala não
 * prova que os outros aparelhos da mesma conta receberam; quem já tem estas revisões ou este efeito ignora o aviso.
 * Só metadados: o áudio nunca passa por aqui.
 */
export async function announceSound(notice: SoundNotice) {
    for (const listen of soundListeners) listen(notice)
    const { campaignId, view, effect } = notice
    try {
        const users = await MemberModel.distinct("userId", { campaignId, status: "joined" })
        const { musica, ambiente } = view(false).channels
        await publishToChannels(users.map(campaignsUserChannel), CAMPAIGN_EVENTS.sound, {
            campaignId,
            revisions: { musica: musica.revision, ambiente: ambiente.revision },
            ...(effect ? { effect: { id: effect.id, trackId: effect.trackId, at: effect.at } } : {}),
        })
    } catch (err) {
        logger.warn({ err, campaignId }, "Falha ao avisar os participantes sobre o som da mesa")
    }
}
