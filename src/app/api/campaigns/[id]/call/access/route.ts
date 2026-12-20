import { z } from "zod"
import { getToken } from "next-auth/jwt"
import { getAuthIntegrationSettings } from "@/features/auth/auth-options"
import { requireAccess } from "@/features/perfix/server/access"
import { deployment } from "@/lib/integrations/deployment"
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
    const actor = await requireAccess("campaigns.play")
    const input = await parseBody(req, z.strictObject({ accessVersion: z.int().positive() }))
    if (!input.ok) return input.response
    try {
        if (actor.realUserId !== actor.userId || req.headers.get("origin") !== deployment("livekit").origin)
            throw new DomainError(403, "Confira a origem e encerre a simulação de usuário.")
        const secureCookie = req.cookies.getAll().some((c) => c.name.startsWith("__Secure-next-auth.session-token"))
        const jwt = await getToken({ req, secureCookie, secret: process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET })
        const expires =
            1000 *
            Math.min(Number(jwt?.exp), Number(jwt?.sessionRenewedAt ?? jwt?.iat) + (await getAuthIntegrationSettings()).maxAgeSeconds)
        if (!jwt || jwt.id !== actor.userId || !Number.isFinite(expires) || expires <= Date.now() + 1000)
            throw new DomainError(401, "Entre novamente.")
        return ok(await admit(params.id, actor.userId, Number(jwt.sessionVersion ?? 0), expires, input.data.accessVersion), {
            headers: { "Cache-Control": "private, no-store" },
        })
    } catch (e) {
        if (e instanceof DomainError) throw e
        throw new DomainError(503, "Chamada indisponível. Tente novamente em instantes.")
    }
})
