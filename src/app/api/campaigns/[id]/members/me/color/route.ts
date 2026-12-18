import { withRoute, parseBody } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { CAMPAIGNS_PLAY_PERMISSION } from "@/features/campaigns/constants"
import { setMyColor } from "@/features/campaigns/server/members"
import { colorSchema } from "@/features/campaigns/schemas"

export const dynamic = "force-dynamic"

export const PATCH = withRoute<{ id: string }>(async ({ req, params }) => {
    const actor = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    const body = await parseBody(req, colorSchema)
    if (!body.ok) return body.response
    return ok(await setMyColor(params.id, actor.id, body.data.primaryColor))
})
