import { ok } from "@/lib/api/responses"
import { DomainError, parseBody, withRoute } from "@/lib/api/route"
import { optionalAccess } from "@/features/perfix/server/auth"
import { handoffRequestSchema } from "@/features/external-apps/schemas"
import { verifyConsentToken } from "@/features/external-apps/server/consent-token"
import { publishExternalAppHandoff } from "@/features/external-apps/server/handoff-service"
import { crossOriginRefusal } from "@/features/external-apps/server/request-origin"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * POST /api/external-apps/handoff — chamado pela página `/conectar` depois da confirmação: audita a autorização (com o
 * administrador real em "Visualizar como") e publica o token de handoff no canal do app (DND-82). Exige sessão, a
 * origem exata do D&Dicas, corpo JSON e a prova de consentimento (`/consent`) desta sessão e desta tentativa; usuário
 * inativo e simulação inválida já viram visitante no `optionalAccess`.
 */
export const POST = withRoute(async ({ req }) => {
    const refusal = crossOriginRefusal(req, { requireJson: true })
    if (refusal) throw new DomainError(refusal.status, refusal.message, refusal.code)
    const access = await optionalAccess()
    if (!access?.userId) throw new DomainError(401, "Faça login no Dungeons & Dicas para conectar sua conta.", "UNAUTHENTICATED")
    const body = await parseBody(req, handoffRequestSchema)
    if (!body.ok) return body.response
    const { app, channelId, nonce, consentToken } = body.data
    if (!verifyConsentToken(consentToken, { userId: access.userId, realUserId: access.realUserId, clientId: app, channelId, nonce })) {
        throw new DomainError(403, "A confirmação expirou ou não pertence a esta conexão. Clique em Conectar de novo.", "CONSENT_INVALID")
    }
    const result = await publishExternalAppHandoff({
        authorizer: { userId: access.userId, realUserId: access.realUserId, simulation: access.dto.simulation },
        clientId: app,
        channelId,
        nonce,
    })
    return ok(result)
})
