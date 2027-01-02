import { z } from "zod"
import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { MADDOX_PLAY_PERMISSION } from "@/features/maddox/constants"
import { confirmReviewRetry } from "@/features/maddox/server/game"

const confirmation = z.strictObject({ attempt: z.uuid(), confirmCharge: z.literal(true) })

export const POST = withRoute<{ id: string }>(async ({ params, req }) => {
    const actor = await requirePermissionActor(MADDOX_PLAY_PERMISSION)
    const body = await parseBody(req, confirmation)
    if (!body.ok) return body.response
    return ok(await confirmReviewRetry(params.id, actor.id, body.data.attempt))
})
