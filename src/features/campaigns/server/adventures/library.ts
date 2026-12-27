import type { AdventureInfo } from "../../adventures/types"
import type { PlanPacing } from "../../chapters/types"
import { CampaignModel } from "../../models"
import { CampaignPlans } from "../../models/plan"
import { plays } from "../../models/plays"
import type { PlanLevels } from "../../plan/schema"

/** O que os cartões dizem ao dono (DND-146): níveis e contagens da aventura, o que nasceu dela e de onde a campanha veio. */
export async function libraryInfo(rows: readonly { _id: unknown; ownerId: string; kind?: string | null; copiedFrom?: string | null }[], userId: string) {
    const mine = rows.filter((row) => row.ownerId === userId)
    const adventures = mine.flatMap((row) => (row.kind === "adventure" ? [String(row._id)] : []))
    const from = mine.flatMap((row) => row.copiedFrom ?? [])
    const origins = new Map((from.length ? await CampaignModel.find({ _id: { $in: from }, ownerId: userId }).select("name").lean() : []).map((row) => [String(row._id), { id: String(row._id), name: row.name }]))
    const created = adventures.length ? await CampaignModel.find({ copiedFrom: { $in: adventures }, ownerId: userId, kind: { $ne: "adventure" } }).select("name copiedFrom").sort({ createdAt: 1 }).lean() : []
    const plans = adventures.length ? await CampaignPlans.find({ campaignId: { $in: adventures } }).select("campaignId pacing nodes.kind nodes.levels").lean<{ campaignId: string; pacing?: PlanPacing | null; nodes: { kind: string; levels?: PlanLevels | null }[] }[]>() : []
    const lived = new Set(adventures.length && from.length ? await plays().distinct("campaignId", { campaignId: { $in: from } }) : [])
    const info = new Map<string, AdventureInfo>()
    for (const id of adventures) {
        const started = created.filter((row) => row.copiedFrom === id).map((row) => ({ id: String(row._id), name: row.name }))
        const nodes = plans.find((plan) => String(plan.campaignId) === id)?.nodes ?? []
        const levels = nodes.flatMap((node) => node.levels ?? [])
        info.set(id, {
            levels: levels.length ? { from: Math.min(...levels.map((row) => row.from)), to: Math.max(...levels.map((row) => row.to)) } : null,
            chapters: nodes.filter((node) => node.kind === "chapter").length,
            sessions: nodes.filter((node) => node.kind === "session").length,
            created: started,
            played: started.length > 0 || lived.has(mine.find((row) => String(row._id) === id)?.copiedFrom ?? ""),
        })
    }
    return { info, origins, pacings: new Map(plans.map((plan) => [String(plan.campaignId), plan.pacing ?? null])) }
}
