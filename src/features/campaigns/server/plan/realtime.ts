import { publishToChannels } from "@/lib/pusher/channels"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { logger } from "@/lib/logger"
import { CAMPAIGN_EVENTS } from "../../constants"

/** O plano mudou (DND-126): só o mestre é avisado, e o evento leva só a campanha. Disparado depois do commit. */
export async function notifyPlan(campaignId: string, ownerId: string) {
    try {
        await publishToChannels([campaignsUserChannel(ownerId)], CAMPAIGN_EVENTS.plan, { campaignId })
    } catch (err) {
        logger.warn({ err, campaignId }, "Falha ao avisar a mudança do plano da campanha")
    }
}
