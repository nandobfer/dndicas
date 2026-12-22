import { publishToChannels } from "@/lib/pusher/channels"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { logger } from "@/lib/logger"
import { MemberModel } from "../../models"
import { CAMPAIGN_EVENTS } from "../../constants"
import type { SoundEffect, SoundView } from "../../sound/schema"

export type SoundNotice = { campaignId: string; view: (owner: boolean) => SoundView; effect?: SoundEffect }
/** Cada sala entrega o aviso às próprias conexões e devolve as contas que alcançou. */
type Listener = (notice: SoundNotice) => string[]
const hub = globalThis as typeof globalThis & { __soundListeners?: Set<Listener> }
export const soundListeners = (hub.__soundListeners ??= new Set<Listener>())

/**
 * Distribui uma mudança já gravada: primeiro às salas e, só para quem está sem sala (campanha sem cena ou em
 * reconexão), um aviso Pusher com metadados. O áudio nunca passa por aqui.
 */
export async function announceSound(notice: SoundNotice) {
    const reached = new Set([...soundListeners].flatMap((listen) => listen(notice)))
    const { campaignId, effect } = notice
    try {
        const users = await MemberModel.distinct("userId", { campaignId, status: "joined" })
        await publishToChannels(users.filter((id) => !reached.has(id)).map(campaignsUserChannel), CAMPAIGN_EVENTS.sound, {
            campaignId,
            ...(effect ? { effect: { id: effect.id, trackId: effect.trackId, at: effect.at } } : {}),
        })
    } catch (err) {
        logger.warn({ err, campaignId }, "Falha ao avisar os participantes sobre o som da mesa")
    }
}
