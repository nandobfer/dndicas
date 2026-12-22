import { publishToChannels } from "@/lib/pusher/channels"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { logger } from "@/lib/logger"
import { CAMPAIGN_EVENTS } from "../../constants"
import { MemberModel } from "../../models"
import type { AnalysisDoc, ItemVisibility } from "../../models/session-analysis"
import { authorizedUsers } from "../table-realtime"

/**
 * Aviso da análise (DND-103). O andamento e os rascunhos avisam só o mestre. Na publicação, `affected` traz os itens que
 * estavam no ar e os que entraram: só quem via ou passa a ver algum é avisado, e sem o id da gravação, que pode ser privada.
 */
export async function notifyAnalysis({ _id, campaignId, createdBy }: Pick<AnalysisDoc, "_id" | "campaignId" | "createdBy">, affected: { visibility: ItemVisibility }[] = []) {
    try {
        const everyone = affected.some(({ visibility }) => visibility.mode === "party")
        const members = affected.flatMap(({ visibility }) => (visibility.mode === "members" ? visibility.memberIds : []))
        const users = await authorizedUsers(campaignId)
        const readers = everyone || members.length ? (await MemberModel.distinct("userId", { campaignId, status: "joined", ...(everyone ? {} : { _id: { $in: members } }) })).map(String) : []
        const players = users.filter((user) => user !== createdBy && readers.includes(user))
        if (users.includes(createdBy)) await publishToChannels([campaignsUserChannel(createdBy)], CAMPAIGN_EVENTS.analysis, { campaignId, recordingId: _id })
        if (players.length) await publishToChannels(players.map(campaignsUserChannel), CAMPAIGN_EVENTS.analysis, { campaignId })
    } catch {
        logger.warn({ session: _id }, "Aviso da análise pendente.")
    }
}
