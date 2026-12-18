import { withRoute, parseBody } from "@/lib/api/route"
import { ok, created } from "@/lib/api/responses"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { CAMPAIGNS_PLAY_PERMISSION } from "@/features/campaigns/constants"
import { listMyCampaigns } from "@/features/campaigns/server/dto"
import { createCampaign } from "@/features/campaigns/server/campaigns"
import { campaignSchema } from "@/features/campaigns/schemas"

export const dynamic = "force-dynamic"

export const GET = withRoute(async () => {
    const actor = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    return ok(await listMyCampaigns(actor.id))
})

export const POST = withRoute(async ({ req }) => {
    const actor = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    const body = await parseBody(req, campaignSchema)
    if (!body.ok) return body.response
    return created(await createCampaign(body.data, actor.id))
})
