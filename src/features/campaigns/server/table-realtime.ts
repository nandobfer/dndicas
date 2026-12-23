import { expandPermissions } from "@nandobfer/perfix"
import { roleRows } from "@/features/perfix/server/access"
import { can } from "@/features/perfix/catalog"
import { User } from "@/features/users/models/user"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { logger } from "@/lib/logger"
import { CampaignModel, MemberModel } from "../models"
import { seatedAt } from "./floors/access"
import {invalidateRooms} from '@/features/hocuspocus/server/lifecycle'
import { CAMPAIGN_EVENTS, CAMPAIGNS_PLAY_PERMISSION } from "../constants"

export async function notifyScenes(campaignId: string, owner: string, version?: number) {
    if(version!==undefined)invalidateRooms(campaignId)
    try {
        const events = [publishToChannels([campaignsUserChannel(owner)], CAMPAIGN_EVENTS.scenes, { campaignId })]
        if (version !== undefined) events.push(notifyTable(campaignId, version))
        await Promise.all(events)
    } catch {
        logger.warn({ campaignId }, "Falha ao notificar alterações da mesa")
    }
}
async function notifyTable(campaignId: string, version: number) {
    const joined = await authorizedUsers(campaignId)
    await publishToChannels(joined.map(campaignsUserChannel), CAMPAIGN_EVENTS.table, { campaignId, version })
}
export async function authorizedUsers(campaignId: string) {
    const ids = await MemberModel.distinct("userId", { campaignId, status: "joined" })
    const [users, roles] = await Promise.all([
        User.find({ _id: { $in: ids }, status: "active", deleted: { $ne: true } })
            .select("roles")
            .lean(),
        roleRows(),
    ])
    const allowed = users
        .filter((u) => can(expandPermissions(roles.filter((r) => u.roles.includes(r.id))), CAMPAIGNS_PLAY_PERMISSION))
        .map((u) => String(u._id))
    const joined = await MemberModel.distinct("userId", { campaignId, status: "joined", userId: { $in: allowed } })
    return joined
}
/** Quem deve saber de uma alteração do andar: os jogadores que estão nele e o mestre. */
export async function floorUsers(campaignId: string, sceneId?: string) {
    const users = await authorizedUsers(campaignId)
    const campaign = sceneId ? await CampaignModel.findById(campaignId).select("ownerId table").lean() : null
    const here = campaign && (await seatedAt(campaign, sceneId!))
    return here ? users.filter((id) => id === campaign.ownerId || here.some((m) => m.userId === id)) : users
}
