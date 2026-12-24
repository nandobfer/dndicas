import { publishToChannels } from "@/lib/pusher/channels"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { logger } from "@/lib/logger"
import { MemberModel } from "../../models"
import { CAMPAIGN_EVENTS } from "../../constants"
import type { DocumentPresentation, Presentation } from "../../media/schema"
import type { Actor } from "./access"
/** `members`: só para estas pessoas. Ausente, para todas as que podem ver. */
type Notify = (campaignId: string, message: Presentation | DocumentPresentation, members?: readonly string[]) => void
const globalHub = globalThis as typeof globalThis & { __mediaListeners?: Set<Notify> }
export const presentations = (globalHub.__mediaListeners ??= new Set<Notify>())
export async function notice(a: Actor, event: "media" | "generation" | "shared" | "mediaRevoked", members?: string[], shareId?: string) {
    try {
        const campaignId = a.campaignId
        const users = await MemberModel.distinct("userId", {
            campaignId,
            status: "joined",
            ...(members ? { _id: { $in: members } } : { userId: { $in: [a.ownerId, a.userId] } }),
        })
        if (users.length) await publishToChannels(users.map(campaignsUserChannel), CAMPAIGN_EVENTS[event], { campaignId, shareId })
    } catch {
        logger.warn({ event }, "Falha ao notificar biblioteca")
    }
}
