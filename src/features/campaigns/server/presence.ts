import { getRawPusherServer } from "@/lib/pusher/server"
import { campaignsPresenceChannel, campaignsPresencePrefix, tablePresenceChannel } from "@/lib/pusher/channel-names"
import { MemberModel } from "../models"
import { requireCampaignMember } from "./access"

/** Cada conta assina só o próprio canal. O broker não divulga saídas de terceiros a sockets revogados. */
export async function lobbyPresence(id: string, userId: string) {
    const { campaign } = await requireCampaignMember(id, userId)
    const campaignId = String(campaign._id)
    const version = campaign.accessVersion
    let channels: Record<string, unknown>
    try {
        const pusher = await getRawPusherServer()
        const response = await pusher.get({ path: "/channels", params: { filter_by_prefix: campaignsPresencePrefix(campaignId, version) } })
        if (!response.ok) return null
        const body = (await response.json()) as { channels?: Record<string, unknown> }
        if (!body.channels) return null
        channels = body.channels
    } catch {
        return null
    }
    const members = await MemberModel.distinct("userId", { campaignId, status: "joined" })
    // A consulta ao broker pode ter atravessado uma remoção.
    const current = await requireCampaignMember(campaignId, userId)
    if (current.campaign.accessVersion !== version) return null
    const table =
        current.campaign.status === "active"
            ? members.filter((member) => Object.hasOwn(channels, tablePresenceChannel(campaignId, version, member)))
            : []
    return {
        version,
        table,
        online: members.filter(
            (member) => table.includes(member) || Object.hasOwn(channels, campaignsPresenceChannel(campaignId, version, member)),
        ),
    }
}
