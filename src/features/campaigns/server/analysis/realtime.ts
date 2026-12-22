import { publishToChannels } from "@/lib/pusher/channels"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { logger } from "@/lib/logger"
import { CAMPAIGN_EVENTS } from "../../constants"
import type { AnalysisDoc } from "../../models/session-analysis"
import { authorizedUsers } from "../table-realtime"

/** Aviso da análise (DND-103): só ids. O andamento e os rascunhos avisam apenas o mestre; a publicação, todos. */
export async function notifyAnalysis(analysis: Pick<AnalysisDoc, "_id" | "campaignId" | "createdBy">, everyone = false) {
    try {
        const users = (await authorizedUsers(analysis.campaignId)).filter((user) => everyone || user === analysis.createdBy)
        if (users.length) await publishToChannels(users.map(campaignsUserChannel), CAMPAIGN_EVENTS.analysis, { campaignId: analysis.campaignId, recordingId: analysis._id })
    } catch {
        logger.warn({ session: analysis._id }, "Aviso da análise pendente.")
    }
}
