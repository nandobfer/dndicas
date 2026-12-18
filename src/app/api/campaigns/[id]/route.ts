import { withRoute, parseBody } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { CAMPAIGNS_PLAY_PERMISSION } from "@/features/campaigns/constants"
import { getCampaignDetail } from "@/features/campaigns/server/dto"
import { updateCampaign } from "@/features/campaigns/server/campaigns"
import { editCampaignSchema } from "@/features/campaigns/schemas"

export const dynamic = "force-dynamic"

export const GET = withRoute<{ id: string }>(async ({ params }) => {
    const actor = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    return ok(await getCampaignDetail(params.id, actor.id))
})

export const PATCH = withRoute<{ id: string }>(async ({ req, params }) => {
    const actor = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    const body = await parseBody(req, editCampaignSchema)
    if (!body.ok) return body.response
    return ok(await updateCampaign(params.id, actor.id, body.data))
})
