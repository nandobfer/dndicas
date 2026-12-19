import { z } from "zod"
import { getToken } from "next-auth/jwt"
import { getAuthIntegrationSettings } from "@/features/auth/auth-options"
import { requireAccess } from "@/features/perfix/server/access"
import { environment } from "@/features/hocuspocus/server/environment"
import { withRoute, DomainError, parseBody } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { missing } from "@/features/campaigns/server/access"
const input = z.strictObject({
    sceneId: z.string().regex(/^[a-f0-9]{24}$/),
    version: z.int().positive(),
    accessVersion: z.int().nonnegative(),
    clientId: z.int().min(0).max(4294967295),
    cursor: z.boolean(),
})
export const POST = withRoute<{ id: string }>(async ({ params, req }) => {
    const access = await requireAccess("campaigns.play")
    if (req.headers.get("origin") !== environment().origin) throw missing()
    const secureCookie = req.cookies.getAll().some((c) => c.name.startsWith("__Secure-next-auth.session-token"))
    const token = await getToken({ req, secureCookie, secret: process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET })
    if (!token || token.id !== access.realUserId) throw missing()
    const expires =
        1000 * Math.min(Number(token.exp), Number(token.sessionRenewedAt ?? token.iat) + (await getAuthIntegrationSettings()).maxAgeSeconds)
    if (!Number.isFinite(expires) || expires <= Date.now()) throw missing()
    const parsed = await parseBody(req, input)
    if (!parsed.ok) return parsed.response
    const { clientId, cursor, ...scope } = parsed.data
    const { admit } = await import("@/features/campaigns/server/realtime/room")
    try {
        const grant = await admit(
            { id: params.id, ...scope },
            {
                id: access.userId,
                realUserId: access.realUserId,
                viewAs: access.viewAsHeader,
                sessionVersion: token.sessionVersion,
                expires,
            },
            clientId,
            cursor,
        )
        return ok(grant, { headers: { "Cache-Control": "private, no-store" } })
    } catch (error) {
        if (error instanceof DomainError) throw error
        throw new DomainError(503, "A sincronização da mesa está indisponível. Tente reconectar em instantes.")
    }
})
