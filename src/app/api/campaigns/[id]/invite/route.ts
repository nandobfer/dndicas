import { withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { CAMPAIGNS_PLAY_PERMISSION } from "@/features/campaigns/constants"
import { inviteLink, rotateInvite } from "@/features/campaigns/server/invites"

export const dynamic = "force-dynamic"

export const GET = withRoute<{ id: string }>(async ({ params }) => {
    const actor = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    return ok(await inviteLink(params.id, actor.id), { headers: { "Cache-Control": "private, no-store" } })
})

export const POST = withRoute<{ id: string }>(async ({ params }) => {
    const actor = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    return ok(await rotateInvite(params.id, actor.id), { headers: { "Cache-Control": "private, no-store" } })
})
