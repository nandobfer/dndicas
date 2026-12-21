import type { NextRequest } from "next/server"
import { getToken } from "next-auth/jwt"
import { getAuthIntegrationSettings } from "@/features/auth/auth-options"
import { requireAccess } from "@/features/perfix/server/access"
import { deployment } from "@/lib/integrations/deployment"
import { DomainError } from "@/lib/api/route"

export async function authorizeCall(req: NextRequest) {
    const actor = await requireAccess("campaigns.play")
    const read = req.method === "GET" || req.method === "HEAD"
    if (
        !actor.userId ||
        actor.realUserId !== actor.userId ||
        ((!read || req.headers.has("origin")) && req.headers.get("origin") !== deployment("livekit").origin)
    )
        throw new DomainError(403, "Confira a origem e encerre a simulação de usuário.")
    const secureCookie = req.cookies.getAll().some((c) => c.name.startsWith("__Secure-next-auth.session-token"))
    const jwt = await getToken({ req, secureCookie, secret: process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET })
    const expires =
        1000 * Math.min(Number(jwt?.exp), Number(jwt?.sessionRenewedAt ?? jwt?.iat) + (await getAuthIntegrationSettings()).maxAgeSeconds)
    if (!jwt || jwt.id !== actor.userId || !Number.isFinite(expires) || expires <= Date.now() + 1000)
        throw new DomainError(401, "Entre novamente.")
    return { user: actor.userId, expires, sessionVersion: Number(jwt.sessionVersion ?? 0) }
}
