import { requirePermissionActor } from "@/features/auth/server/actor"
import { withRoute, type RouteArgs } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { TableOps } from "@/features/campaigns/models/table-operations"
import { TokenOps } from "@/features/campaigns/models/tokens"
import { DrawingOps } from "@/features/campaigns/models/drawings"
import { missing, requireCampaignMember, requireActiveCampaign } from "@/features/campaigns/server/access"
import { requireFloor, wantedScene } from "@/features/campaigns/server/floors/access"
import { measureRecovery, measuring } from "@/features/campaigns/server/telemetry"
import { SYNC_REASON_HEADER, SYNC_RECHECK } from "@/features/campaigns/telemetry-catalog"
import { z } from "zod"
type Args = RouteArgs<{ id: string; operationId: string }>
/** Quem acha o comando não o reenvia, então o desfecho sai daqui. Na conferência da volta, quem não acha também não o reenvia mais. */
export const GET = withRoute<{ id: string; operationId: string }>(async ({ params, req }) => {
    const rechecking = req.headers.get(SYNC_REASON_HEADER) === SYNC_RECHECK
    const result = await measureRecovery({ headers: req.headers, campaignId: params.id, operation: params.operationId }, () => find({ params, req }), (found) => (found ? "confirmed" : rechecking ? "failed" : undefined))
    return ok({ result }, { headers: { "Cache-Control": "private, no-store" } })
})
async function find({ params, req }: Args) {
    const { id: actor, realUserId } = await requirePermissionActor("campaigns.play")
    // A conferência só serve à medição: desligada, não lê nada.
    if (req.headers.get(SYNC_REASON_HEADER) === SYNC_RECHECK && !measuring()) return null
    const { campaign, member } = await requireCampaignMember(params.id, actor)
    requireActiveCampaign(campaign.status)
    const version = campaign.table?.version
    if (!version || !z.uuid().safeParse(params.operationId).success) throw missing()
    // A resposta de um comando próprio continua consultável depois da troca de andar.
    const sceneId = wantedScene(req) ?? (await requireFloor(campaign, member)).sceneId
    const scope = { campaignId: params.id, sceneId, actor, operation: params.operationId }
    const current = await TableOps.findOne({ campaignId: params.id, operation: params.operationId }).lean()
    if (current) {
        const allowed =
            current.sceneId === sceneId &&
            current.memberId === String(member._id) &&
            current.actor === actor &&
            current.realUserId === realUserId &&
            current.version === version &&
            current.accessVersion === campaign.accessVersion
        if (!allowed) return null
        const detail = current.kind === "group" || new URL(req.url).searchParams.get("editor") === "1"
        return {
            kind: current.kind,
            revision: current.revision,
            ...(detail ? { created: member.role === "owner" && campaign.ownerId === actor ? current.created : [], sequence: current.sequence } : {}),
        }
    }
    const token = await TokenOps.findOne({ ...scope, draft: false })
        .select("command sequence")
        .lean()
    const signature = token && JSON.parse(token.command)
    const drawing = await DrawingOps.findOne({ ...scope, realUserId, version, accessVersion: campaign.accessVersion }).lean()
    return signature && signature[1] === realUserId && signature[4] === String(version) && signature[6] === String(campaign.accessVersion)
        ? { kind: "tokens", revision: token?.sequence }
        : drawing
          ? { kind: "drawings", revision: drawing.revision }
          : null
}
