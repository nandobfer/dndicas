import { withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { CAMPAIGNS_PLAY_PERMISSION } from "@/features/campaigns/constants"
import { archiveCampaign } from "@/features/campaigns/server/campaigns"

export const dynamic = "force-dynamic"

export const POST = withRoute<{ id: string }>(async ({ params }) => {
    const actor = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    return ok(await archiveCampaign(params.id, actor.id))
})
