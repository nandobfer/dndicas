import mongoose from "mongoose"
import { scheduleReview } from "@/features/livekit/server/events"
import { dbConnect } from "@/lib/db"
import { DomainError } from "@/lib/api/route"
import { MemberModel } from "../models"
import { missing, requireActiveCampaign, requireCampaignMember } from "./access"
import { changed } from "./realtime"
import { Npcs } from "../models/preparation"
import { clearTools } from "./tool-realtime"

export async function setMyColor(id: string, userId: string, primaryColor: string) {
    await dbConnect()
    await mongoose.connection.transaction(async (session) => {
        const { campaign, member } = await requireCampaignMember(id, userId, session)
        requireActiveCampaign(campaign.status)
        campaign.revision++
        await campaign.save({ session })
        member.primaryColor = primaryColor
        await member.save({ session })
    })
    await changed(id, userId, "ATUALIZAR", { primaryColor }, "color")
    return { primaryColor }
}

/** Sem alvo, a operação é uma saída voluntária. Só o mestre pode remover por id. */
export async function removeMember(requestId: string, userId: string, memberId?: string) {
    await dbConnect()
    const status = memberId === undefined ? "left" : "removed"
    const revoked = await mongoose.connection.transaction(async (session) => {
        const { campaign, member } = await requireCampaignMember(requestId, userId, session)
        const id = String(campaign._id)
        let target = member
        if (memberId !== undefined) {
            if (campaign.ownerId !== userId || member.role !== "owner") throw new DomainError(403, "Só o mestre pode remover jogadores.")
            requireActiveCampaign(campaign.status)
            if (!mongoose.isObjectIdOrHexString(memberId)) throw missing()
            const player = await MemberModel.findOne({
                _id: memberId,
                campaignId: id,
                status: "joined",
            }).session(session)
            if (!player) throw missing()
            target = player
        }
        if (target.role === "owner" || target.userId === campaign.ownerId)
            throw new DomainError(409, "O mestre não pode sair ou ser removido da campanha.")
        campaign.accessVersion++
        await campaign.save({ session })
        target.status = status
        if (status === "left") target.leftAt = new Date()
        else target.removedAt = new Date()
        await target.save({ session })
        const { Shares } = await import("../models/media")
        await Shares.updateMany(
            { campaignId: id, recipients: String(target._id) },
            { $pull: { recipients: String(target._id) }, $inc: { revision: 1 } },
            { session },
        )
        await (await import("./exploration")).forget({ campaignId: id, memberId: String(target._id) }, session)
        const filter = { campaignId: id, controllerMemberId: String(target._id) }
        const controls = await Npcs.distinct("_id", filter).session(session)
        await Npcs.updateMany(
            filter,
            {
                $unset: { controllerMemberId: 1, permissions: 1 },
                $inc: { revision: 1 },
                $set: { updatedBy: userId },
            },
            { session },
        )
        await (await import("./exploration")).exploreActive(id, campaign.table?.activeScene, session)
        return { id, userId: target.userId, controls }
    })
    clearTools(revoked.id)
    scheduleReview(revoked.id)
    await changed(
        revoked.id,
        userId,
        "ATUALIZAR",
        { member: revoked.userId, status, revokedControls: revoked.controls },
        "members",
        revoked.userId,
    )
    return { status }
}
