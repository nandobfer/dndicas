import mongoose, { type ClientSession } from "mongoose"
import { requireCampaignMember, requireActiveCampaign, missing } from "../access"
import { Assets, Shares } from "../../models/media"
import { DomainError } from "@/lib/api/route"
export type Actor = { campaignId: string; memberId: string; userId: string; owner: boolean; ownerId: string }
export const denied = () => new DomainError(403, "Ação não permitida.")
export async function checkGeneratorAccess(userId: string, session: ClientSession | null = null) {
    const { resolveAccess, requirePermissions } = await import("@/features/perfix/server/access")
    requirePermissions(await resolveAccess(userId, "none", session), "campaigns.play")
}
export const conflict = () => new DomainError(409, "O material mudou. Atualize e confira antes de continuar.")
export async function actor(id: string, userId: string, session: ClientSession | null = null, write = false): Promise<Actor> {
    const { campaign, member } = await requireCampaignMember(id, userId, session)
    if (write) {
        requireActiveCampaign(campaign.status)
        if (session) {
            campaign.revision++
            await campaign.save({ session, timestamps: false })
        }
    }
    return {
        campaignId: String(campaign._id),
        memberId: String(member._id),
        ownerId: campaign.ownerId,
        userId,
        owner: campaign.ownerId === userId && member.role === "owner",
    }
}
export function mutate<T>(a: Actor, fn: (s: ClientSession) => Promise<T>) {
    return mongoose.connection.transaction(async (s) => {
        const now = await actor(a.campaignId, a.userId, s, true)
        if (now.memberId !== a.memberId || now.owner !== a.owner) throw denied()
        return fn(s)
    })
}
export async function asset(a: Pick<Actor, "memberId" | "campaignId" | "owner">, key: string, s: ClientSession | null = null, read = false) {
    const row = await Assets.findOne({ _id: key, campaignId: a.campaignId, status: "ready" }).session(s)
    if (!row) throw missing()
    if (!a.owner && row.memberId !== a.memberId) {
        if (!read || !(await Shares.exists({ campaignId: a.campaignId, assetId: key, recipients: a.memberId, revokedAt: null }).session(s)))
            throw missing()
    }
    return row
}
