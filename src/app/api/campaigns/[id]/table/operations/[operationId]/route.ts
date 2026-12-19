import { requirePermissionActor } from "@/features/auth/server/actor"
import { withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { TokenOps } from "@/features/campaigns/models/tokens"
import { DrawingOps } from "@/features/campaigns/models/drawings"
import { missing, requireCampaignMember, requireActiveCampaign } from "@/features/campaigns/server/access"
import { z } from "zod"
export const GET = withRoute<{ id: string; operationId: string }>(async ({ params }) => {
    const { id: actor, realUserId } = await requirePermissionActor("campaigns.play")
    const { campaign } = await requireCampaignMember(params.id, actor)
    requireActiveCampaign(campaign.status)
    const sceneId = campaign.table?.activeScene?.sceneId,
        version = campaign.table?.version
    if (!sceneId || !z.uuid().safeParse(params.operationId).success) throw missing()
    const scope = { campaignId: params.id, sceneId, actor, operation: params.operationId }
    const token = await TokenOps.findOne({ ...scope, draft: false })
        .select("command sequence")
        .lean()
    const signature = token && JSON.parse(token.command)
    const drawing = await DrawingOps.findOne({ ...scope, realUserId, version, accessVersion: campaign.accessVersion }).lean()
    const result =
        signature && signature[1] === realUserId && signature[4] === String(version) && signature[6] === String(campaign.accessVersion)
            ? { kind: "tokens", revision: token?.sequence }
            : drawing
              ? { kind: "drawings", revision: drawing.revision }
              : null
    return ok({ result }, { headers: { "Cache-Control": "private, no-store" } })
})
