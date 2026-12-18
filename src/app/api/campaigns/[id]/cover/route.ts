import { withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { CAMPAIGNS_PLAY_PERMISSION } from "@/features/campaigns/constants"
import { readCover, changeCover } from "@/features/campaigns/server/covers"

export const dynamic = "force-dynamic"

export const GET = withRoute<{ id: string }>(async ({ params }) => {
    const actor = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    return await readCover(params.id, actor.id)
})

export const POST = withRoute<{ id: string }>(async ({ req, params }) => {
    const actor = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    return ok(await changeCover(params.id, actor.id, req))
})

export const DELETE = withRoute<{ id: string }>(async ({ params }) => {
    const actor = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    return ok(await changeCover(params.id, actor.id))
})
