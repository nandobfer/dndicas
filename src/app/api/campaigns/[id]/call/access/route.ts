import { z } from "zod"
import { authorizeCall } from "@/features/campaigns/server/call/authorization"
import { requireAccess } from "@/features/perfix/server/access"
import { withRoute, DomainError, parseBody } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { admit, roster } from "@/features/campaigns/server/call/access"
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
        const { user, sessionVersion, expires } = await authorizeCall(req)
        return ok(await admit(params.id, user, sessionVersion, expires, input.data.accessVersion), {
            headers: { "Cache-Control": "private, no-store" },
        })
    } catch (e) {
        if (e instanceof DomainError) throw e
        throw new DomainError(503, "Chamada indisponível. Tente novamente em instantes.")
    }
})
