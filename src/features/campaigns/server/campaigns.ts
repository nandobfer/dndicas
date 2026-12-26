import mongoose from "mongoose"
import { dbConnect } from "@/lib/db"
import { CAMPAIGN_COLORS } from "../constants"
import { CampaignModel, MemberModel } from "../models"
import type { CampaignEdit, CampaignInput } from "../schemas"
import { requireCampaignOwner } from "./access"
import { getCampaignDetail } from "./dto"
import { changed } from "./realtime"
import { clearTokenGestures } from "./token-realtime"
import { clearTools } from "./tool-realtime"

export async function createCampaign(input: CampaignInput, userId: string) {
    await dbConnect()
    const id = await mongoose.connection.transaction(async (session) => {
        const campaign = new CampaignModel({
            name: input.name,
            description: input.description,
            ownerId: userId,
        })
        await campaign.save({ session })
        await new MemberModel({
            campaignId: campaign._id,
            userId,
            role: "owner",
            primaryColor: CAMPAIGN_COLORS[0],
        }).save({ session })
        return String(campaign._id)
    })
    await changed(id, userId, "CRIAR", { name: input.name })
    return getCampaignDetail(id, userId)
}

export async function updateCampaign(id: string, userId: string, input: CampaignEdit) {
    await dbConnect()
    await mongoose.connection.transaction(async (session) => {
        const c = await requireCampaignOwner(id, userId, session)
        if (input.name !== undefined) c.name = input.name
        if (input.description !== undefined) c.description = input.description
        for (const [option, on] of Object.entries(input.characterOptions ?? {})) c.set(`characterOptions.${option}`, on)
        await c.save({ session })
    })
    // As opções de personagem não mudam nada na sala: a mesa continua aberta.
    const rooms = input.name !== undefined || input.description !== undefined
    await changed(id, userId, "ATUALIZAR", input, undefined, undefined, rooms)
    return getCampaignDetail(id, userId)
}

export async function archiveCampaign(id: string, userId: string) {
    await dbConnect()
    await mongoose.connection.transaction(async (session) => {
        const c = await requireCampaignOwner(id, userId, session)
        const {sessions}=await import('../models/recordings')
        const {deployment}=await import('@/lib/integrations/deployment')
        if(await sessions().findOne({campaignId:String(c._id),instance:deployment('livekit').instance,open:true},{session})){
            const {DomainError}=await import('@/lib/api/route')
            throw new DomainError(409,'Encerre a gravação e aguarde a finalização antes de arquivar.')
        }
        c.status = "archived"
        c.archivedAt = new Date()
        await c.save({ session })
    })
    clearTokenGestures(id.toLowerCase())
    clearTools(id.toLowerCase())
    ;(await import('@/features/livekit/server/events')).scheduleReview(id.toLowerCase())
    await changed(id, userId, "ATUALIZAR", { status: "archived" })
    return { archived: true }
}
