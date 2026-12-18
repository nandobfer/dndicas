import { auth } from "@/core/auth/server"
import { ok } from "@/lib/api/responses"
import { DomainError, parseBody, withRoute } from "@/lib/api/route"
import { handoffRequestSchema } from "@/features/external-apps/schemas"
import { publishExternalAppHandoff } from "@/features/external-apps/server/handoff-service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * POST /api/external-apps/handoff — chamado pela página `/conectar` depois da confirmação: publica o token de
 * handoff no canal do app (DND-82). Exige sessão; usuário inativo já é tratado como visitante pelo `auth()`.
 */
export const POST = withRoute(async ({ req }) => {
    const { userId } = await auth()
    if (!userId) throw new DomainError(401, "Faça login no Dungeons & Dicas para conectar sua conta.", "UNAUTHENTICATED")
    const body = await parseBody(req, handoffRequestSchema)
    if (!body.ok) return body.response
    const result = await publishExternalAppHandoff({ userId, clientId: body.data.app, channelId: body.data.channelId, nonce: body.data.nonce })
    return ok(result)
})
