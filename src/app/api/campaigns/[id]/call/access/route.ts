import { z } from "zod"
import { authorizeCall } from "@/features/campaigns/server/call/authorization"
import { requireAccess } from "@/features/perfix/server/access"
import { withRoute, DomainError, parseBody } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { admit, roster } from "@/features/campaigns/server/call/access"
import { measureCampaign } from "@/features/campaigns/server/telemetry"
export const GET = withRoute<{ id: string }>(async ({ params }) => {
    const actor = await requireAccess("campaigns.play")
    if (actor.realUserId !== actor.userId) throw new DomainError(403, "Encerre a simulação de usuário.")
    try {
        return ok(await roster(params.id, actor.userId), { headers: { "Cache-Control": "private, no-store" } })
    } catch (e) {
        if (e instanceof DomainError) throw e
        throw new DomainError(503, "Chamada indisponível.")
    }
})

export const POST = withRoute<{ id: string }>(async ({ params, req }) => {
    const input = await parseBody(req, z.strictObject({ accessVersion: z.int().positive() }))
    if (!input.ok) return input.response
    try {
        const granted = await measureCampaign("call.admit", async () => {
            const { user, sessionVersion, expires } = await authorizeCall(req)
            return admit(params.id, user, sessionVersion, expires, input.data.accessVersion)
        })
        return ok(granted, {
            headers: { "Cache-Control": "private, no-store" },
        })
    } catch (e) {
        if (e instanceof DomainError) throw e
        throw new DomainError(503, "Chamada indisponível. Tente novamente em instantes.")
    }
})
