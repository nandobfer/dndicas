import type { ClientSession } from "mongoose"
import { COPY_LIMITS as L } from "../../adventures/constants"
import type { CopyRequest } from "../../adventures/schema"
import { ATLAS_LIMITS } from "../../atlas/constants"
import { MATERIAL_LIMITS } from "../../materials/constants"
import { AtlasNodes } from "../../models/atlas"
import { materials } from "../../models/materials"
import { CampaignPlans } from "../../models/plan"
import { PLAN_LIMITS } from "../../plan/constants"
import type { PlanContent } from "../../plan/types"
import { usedBytes } from "../materials/uploads"

export type LimitIssue = "space" | "limit"
interface Arriving {
    docs: readonly { collection: string; doc: Record<string, unknown> }[]
    plan: Pick<PlanContent, "nodes" | "paths" | "arcs">
}

/**
 * O que entra cabe no destino (DND-146)? Na separação, só avisa cedo; quem decide é a conferência com `session`, na conclusão, depois de
 * travar a campanha: entre uma e outra, outra cópia pode ter ocupado o lugar.
 */
export async function checkRoom(targetId: string, target: CopyRequest["target"], { docs, plan }: Arriving, session?: ClientSession): Promise<LimitIssue | null> {
    const count = (name: string) => docs.filter((row) => row.collection === name).length
    const bytes = docs.reduce((sum, row) => sum + (row.collection === "campaign_material_versions" ? Number(row.doc.size ?? 0) : 0), 0)
    const existing = target.kind === "existing"
    const theirs = existing ? await CampaignPlans.findOne({ campaignId: targetId }).select({ "nodes.id": 1, "paths.id": 1, "arcs.id": 1 }).session(session ?? null).lean() : null
    if ((existing ? await usedBytes(targetId, session) : 0) + bytes > MATERIAL_LIMITS.campaignBytes) return "space"
    const places = count("campaign_atlas_nodes")
    const books = count("campaign_materials")
    const over =
        (existing && docs.length > L.existingDocs) ||
        (theirs?.nodes?.length ?? 0) + plan.nodes.length > PLAN_LIMITS.nodes ||
        (theirs?.paths?.length ?? 0) + plan.paths.length > PLAN_LIMITS.paths ||
        (theirs?.arcs?.length ?? 0) + plan.arcs.length > PLAN_LIMITS.arcs ||
        (places > 0 && (existing ? await AtlasNodes.countDocuments({ campaignId: targetId }).session(session ?? null) : 0) + places > ATLAS_LIMITS.places) ||
        (books > 0 && (existing ? await materials().countDocuments({ campaignId: targetId }, { session }) : 0) + books > MATERIAL_LIMITS.materials)
    return over ? "limit" : null
}
