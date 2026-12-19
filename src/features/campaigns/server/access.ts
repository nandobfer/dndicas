import mongoose, { type ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { CampaignModel, MemberModel } from "../models"

export const missing = () => new DomainError(404, "Campanha não encontrada.", "NOT_FOUND")
export function requireActiveCampaign(status: string) {
    if (status !== "active") throw new DomainError(409, "Esta campanha está arquivada.", "ARCHIVED")
}

export async function requireCampaignMember(id: string, userId: string, session: ClientSession | null = null) {
    if (!mongoose.isObjectIdOrHexString(id)) throw missing()
    await dbConnect()
    const campaign = await CampaignModel.findById(id).session(session)
    if (!campaign) throw missing()
    const member = await MemberModel.findOne({ campaignId: campaign._id, userId, status: "joined" }).session(session)
    if (!member) throw missing()
    return { campaign, member }
}

export async function requireCampaignOwner(id: string, userId: string, session: ClientSession | null = null) {
    const campaign = await requireReadingOwner(id, userId, session)
    requireActiveCampaign(campaign.status)
    return campaign
}

export async function requireReadingOwner(id: string, userId: string, session: ClientSession | null = null) {
    const { campaign, member } = await requireCampaignMember(id, userId, session)
    if (campaign.ownerId !== userId || member.role !== "owner") throw new DomainError(403, "Somente o mestre pode fazer isso.", "OWNER_ONLY")
    return campaign
}

export async function isActiveCampaignMember(id: string, userId: string, version: number, table = false) {
    try {
        const { campaign } = await requireCampaignMember(id, userId)
        return campaign.accessVersion === version && (!table || campaign.status === 'active')
    } catch (error) {
        if (error instanceof DomainError && error.status === 404) return false
        throw error
    }
}
