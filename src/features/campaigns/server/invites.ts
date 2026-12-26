import { randomBytes } from "node:crypto"
import mongoose, { type ClientSession } from "mongoose"
import { dbConnect } from "@/lib/db"
import { DomainError } from "@/lib/api/route"
import { CAMPAIGN_COLORS } from "../constants"
import { CampaignModel, MemberModel } from "../models"
import { requireCampaignOwner } from "./access"
import { userLabels } from "./dto"
import { invitedCharacters, readPublished } from "./presentation/queries"
import { changed } from "./realtime"
import { requirePlayable } from "./adventures/playable"
import { measureCampaign } from "./telemetry"

export async function inviteLink(id: string, userId: string) {
    const campaign = await requireCampaignOwner(id, userId)
    requirePlayable(campaign)
    const current = await CampaignModel.findOne({ _id: campaign._id, status: "active" }).select("+invite.token").lean()
    return { token: current?.invite?.token ?? null }
}

export async function rotateInvite(id: string, userId: string) {
    await dbConnect()
    const token = randomBytes(32).toString("base64url")
    await mongoose.connection.transaction(async (session) => {
        const campaign = await requireCampaignOwner(id, userId, session)
        requirePlayable(campaign)
        campaign.set("invite", { token, rotatedAt: new Date() })
        await campaign.save({ session })
    })
    await changed(id, userId, "ENVIAR_CONVITE", { via: "link" }, undefined, undefined, false)
    return { token }
}

const invalid = () => new DomainError(404, "Convite inválido ou expirado. Peça um novo link ao mestre.", "INVALID_INVITE")
async function requireValidInvite(token: string, userId: string, session: ClientSession | null = null) {
    if (!/^[\w-]{43}$/.test(token)) throw invalid()
    const campaign = await CampaignModel.findOne({ "invite.token": token }).session(session)
    if (!campaign) throw invalid()
    requirePlayable(campaign)
    const member = await MemberModel.findOne({ campaignId: campaign._id, userId }).session(session)
    if (member?.status === "removed")
        throw new DomainError(403, "Você foi removido desta campanha e não pode voltar por convite.", "MEMBER_REMOVED")
    return { campaign, member }
}

export async function previewInvite(token: string, userId: string) {
    await dbConnect()
    const { campaign, member } = await requireValidInvite(token, userId)
    const owner = (await userLabels([campaign.ownerId])).get(campaign.ownerId)
    return {
        campaignId: String(campaign._id),
        name: campaign.name,
        ownerName: owner?.name ?? "Mestre",
        alreadyMember: member?.status === "joined",
        presentation: await readPublished(String(campaign._id)),
        characters: await invitedCharacters(campaign),
        memberCount: await MemberModel.countDocuments({ campaignId: campaign._id, status: "joined" }),
    }
}

async function persistJoin(token: string, userId: string) {
    return mongoose.connection.transaction(async (session) => {
        const { campaign, member } = await requireValidInvite(token, userId, session)
        const campaignId = String(campaign._id)
        if (member?.status === "joined") return { campaignId, joined: false }
        // Escrever na campanha antes do vínculo serializa aceites, renovação e arquivamento.
        const result = await CampaignModel.updateOne(
            { _id: campaign._id, "invite.token": token, status: "active" },
            { $inc: { revision: 1 } },
            { session },
        )
        if (!result.modifiedCount) throw invalid()
        if (member) {
            member.status = "joined"
            member.joinedAt = new Date()
            member.leftAt = null
            // Outra participação: o tempo até ficar pronto recomeça.
            member.set({ readiness: undefined, readiedAt: undefined })
            await member.save({ session })
        } else {
            const rows = await MemberModel.find({ campaignId, status: "joined" }).select("primaryColor").session(session).lean()
            const count = (color: string) => rows.filter((row) => row.primaryColor === color).length
            const primaryColor = CAMPAIGN_COLORS.reduce((best, color) => (count(color) < count(best) ? color : best))
            await new MemberModel({ campaignId, userId, role: "player", primaryColor, invitedBy: campaign.ownerId }).save({ session })
        }
        await (await import("./exploration")).exploreFloors(campaign, session)
        return { campaignId, joined: true }
    })
}

export async function joinByInvite(token: string, userId: string) {
    // Quem já participa só está voltando pela URL do convite: não é uma entrada.
    const { campaignId, joined } = await measureCampaign("invite.accept", () => join(token, userId), { skip: (value) => !value.joined })
    if (joined) await changed(campaignId, userId, "ACEITAR_CONVITE", { status: "joined" }, "members")
    return { campaignId }
}
async function join(token: string, userId: string) {
    await dbConnect()
    return persistJoin(token, userId).catch(async (error: unknown) => {
        // E11000 não é repetido automaticamente pelo driver. Só o vínculo vigente vale como sucesso.
        if (!(error instanceof mongoose.mongo.MongoServerError) || error.code !== 11000) throw error
        const { campaign, member } = await requireValidInvite(token, userId)
        if (member?.status !== "joined") throw new DomainError(409, "A participação mudou. Abra o convite novamente.")
        return { campaignId: String(campaign._id), joined: false }
    })
}
