import { requirePermissionActor } from "@/features/auth/server/actor"
import { withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { TableOps } from "@/features/campaigns/models/table-operations"
import { TokenOps } from "@/features/campaigns/models/tokens"
import { DrawingOps } from "@/features/campaigns/models/drawings"
import { missing, requireCampaignMember, requireActiveCampaign } from "@/features/campaigns/server/access"
import { requireFloor, wantedScene } from "@/features/campaigns/server/floors/access"
import { countRecovery } from "@/features/campaigns/server/telemetry"
import { SYNC_REASON_HEADER, syncReason } from "@/features/campaigns/telemetry-catalog"
import { z } from "zod"
export const GET = withRoute<{ id: string; operationId: string }>(async ({ params, req }) => {
    const { id: actor, realUserId } = await requirePermissionActor("campaigns.play")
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
        // A sala não respondeu e o comando já tinha valido: não haverá reenvio para contar.
        if (allowed && syncReason(req.headers.get(SYNC_REASON_HEADER)) === "fallback") countRecovery({ campaignId: params.id, operation: params.operationId }, "confirmed")
        const detail = current.kind === "group" || new URL(req.url).searchParams.get("editor") === "1"
        return ok(
            {
                result: allowed
                    ? {
                          kind: current.kind,
                          revision: current.revision,
                          ...(detail
                              ? {
                                    created: member.role === "owner" && campaign.ownerId === actor ? current.created : [],
                                    sequence: current.sequence,
                                }
                              : {}),
                      }
                    : null,
            },
            { headers: { "Cache-Control": "private, no-store" } },
        )
    }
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
