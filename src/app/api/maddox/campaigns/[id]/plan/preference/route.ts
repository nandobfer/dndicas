import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { MADDOX_PLAY_PERMISSION } from "@/features/maddox/constants"
import { command, preferenceSchema } from "@/features/maddox/server/plan/service"

export const POST = withRoute<{ id: string }>(async ({ params, req }) => {
    const actor = await requirePermissionActor(MADDOX_PLAY_PERMISSION)
    return ok(await command(params.id, actor.id, await parseBody(req, preferenceSchema)))
})
