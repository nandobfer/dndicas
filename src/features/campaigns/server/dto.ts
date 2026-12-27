import { withBasePath } from "@/lib/base-path"
import { User } from "@/features/users/models/user"
import { dbConnect } from "@/lib/db"
import { CampaignModel, MemberModel } from "../models"
import type { Campaign, CampaignMember } from "../types"
import { characterOptionsOf } from "../character-options"
import { missing, requireCampaignMember } from "./access"
import { conclusions } from "../models/conclusion"
import { libraryInfo } from "./adventures/library"
import { expectedPartySchema } from "../adventures/schema"
import { inheritedDefaults } from "../format/view"
import { knownFormat, planningOf } from "./defaults"

export async function userLabels(ids: string[]) {
    const users = await User.find({ _id: { $in: [...new Set(ids)] } })
        .select("name username avatarUrl")
        .lean()
    return new Map(users.map((user) => [String(user._id), { name: user.name?.trim() || user.username || "Usuário", avatarUrl: user.avatarUrl || null }]))
}

/** A mesma lista explícita de campos serve ao card e ao lobby. */
async function present(ids: string[], userId: string): Promise<Campaign[]> {
    if (!ids.length) return []
    const campaigns = await CampaignModel.find({ _id: { $in: ids } })
        .sort({ updatedAt: -1 })
        .lean()
    const rows = await MemberModel.find({ campaignId: { $in: ids }, status: "joined" })
        .sort({ role: 1, joinedAt: 1, _id: 1 })
        .lean()
    const labels = await userLabels(rows.map((row) => row.userId))
    const { info, origins, pacings } = await libraryInfo(campaigns, userId)
    const concluded = new Set((await conclusions().find({ _id: { $in: ids }, ownerId: userId, status: "concluded" }, { projection: { _id: 1 } }).toArray()).map((row) => row._id))
    const groups = new Map<string, CampaignMember[]>()
    for (const row of rows) {
        const id = String(row.campaignId)
        const members = groups.get(id) ?? []
        members.push({
            id: String(row._id),
            userId: row.userId,
            role: row.role,
            primaryColor: row.primaryColor,
            ...(labels.get(row.userId) ?? { name: "Usuário", avatarUrl: null }),
        })
        groups.set(id, members)
    }
    return campaigns.flatMap((c) => {
        const id = String(c._id),
            members = groups.get(id) ?? [],
            me = members.find((m) => m.userId === userId)
        if (!me) return []
        const adventure = c.kind === "adventure"
        const planned = planningOf(c).defaults
        const format = knownFormat(c)
        const defaults = adventure ? inheritedDefaults(format, planned, expectedPartySchema.safeParse(c.expectedParty).data, pacings.get(id)) : planned
        const origin = me.role === "owner" ? origins.get(c.copiedFrom ?? "") : undefined
        return [
            {
                id,
                name: c.name,
                description: c.description,
                system: c.system,
                ownerName: labels.get(c.ownerId)?.name ?? "Mestre",
                coverUrl: c.coverUrl ? withBasePath(c.coverUrl) : null,
                status: c.status,
                accessVersion: c.accessVersion,
                characterOptions: characterOptionsOf(c.characterOptions),
                updatedAt: c.updatedAt.toISOString(),
                members,
                me,
                ...(adventure ? { kind: "adventure" as const, adventure: info.get(id) } : {}),
                ...(format ? { format, ...(me.role === "owner" ? { defaults } : {}) } : {}),
                ...(origin ? { origin } : {}),
                ...(me.role === "owner" && concluded.has(id) ? { concluded: true as const } : {}),
            },
        ]
    })
}

export async function listMyCampaigns(userId: string) {
    await dbConnect()
    const ids = await MemberModel.distinct("campaignId", { userId, status: "joined" })
    return present(ids.map(String), userId)
}
export async function getCampaignDetail(id: string, userId: string) {
    await requireCampaignMember(id, userId)
    const [campaign] = await present([id], userId)
    if (!campaign) throw missing()
    return campaign
}
