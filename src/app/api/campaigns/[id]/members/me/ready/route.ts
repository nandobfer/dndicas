import { z } from "zod"
import { DomainError, parseBody, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { CAMPAIGNS_PLAY_PERMISSION } from "@/features/campaigns/constants"
import { setReady } from "@/features/campaigns/server/readiness"

export const dynamic = "force-dynamic"

const readySchema = z.strictObject({ ready: z.boolean() })

export const PUT = withRoute<{ id: string }>(async ({ req, params }) => {
    const actor = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Quem olha pela conta de outra pessoa não confirma presença no lugar dela.
    if (actor.realUserId && actor.realUserId !== actor.id) throw new DomainError(403, "Só a própria pessoa pode avisar que está pronta.", "SIMULATED")
    const body = await parseBody(req, readySchema)
    if (!body.ok) return body.response
    return ok(await setReady(params.id, actor.id, body.data.ready))
})
