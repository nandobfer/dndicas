import { withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { CAMPAIGNS_PLAY_PERMISSION } from "@/features/campaigns/constants"
import { previewInvite, joinByInvite } from "@/features/campaigns/server/invites"

export const dynamic = "force-dynamic"

export const GET = withRoute<{ token: string }>(async ({ params }) => {
    const actor = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    return ok(await previewInvite(params.token, actor.id))
})

export const POST = withRoute<{ token: string }>(async ({ params }) => {
    const actor = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    return ok(await joinByInvite(params.token, actor.id))
})
