import { logger } from "@/lib/logger"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { CAMPAIGN_EVENTS } from "../../constants"
import { isMaster } from "../materials/access"

/** Um rascunho de mapa mudou (DND-158): só o mestre é avisado, em todas as abas, e o evento leva só a campanha. */
export async function notifyBattlemaps(campaignId: string, ownerId: string) {
    try {
        if (!(await isMaster(campaignId, ownerId))) return
        await publishToChannels([campaignsUserChannel(ownerId)], CAMPAIGN_EVENTS.battlemaps, { campaignId })
    } catch {
        logger.warn({ campaignId }, "Falha ao avisar a mudança de um rascunho de mapa")
    }
}
