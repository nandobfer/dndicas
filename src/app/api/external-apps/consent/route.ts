import { ok } from "@/lib/api/responses"
import { DomainError, parseBody, withRoute } from "@/lib/api/route"
import { optionalAccess } from "@/features/perfix/server/auth"
import { EXTERNAL_APP_TEXTS } from "@/features/external-apps/constants"
import { consentRequestSchema } from "@/features/external-apps/schemas"
import { findActiveExternalApp } from "@/features/external-apps/server/apps-service"
import { createConsentToken } from "@/features/external-apps/server/consent-token"
import { crossOriginRefusal } from "@/features/external-apps/server/request-origin"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * POST /api/external-apps/consent — chamado pela página `/conectar` no clique em Conectar: devolve a prova de
 * consentimento ligada à sessão e à tentativa (DND-82, CSRF). Só aceita a origem exata do D&Dicas e corpo JSON; sem
 * CORS, outra origem não consegue ler a resposta.
 */
export const POST = withRoute(async ({ req }) => {
    const refusal = crossOriginRefusal(req, { requireJson: true })
    if (refusal) throw new DomainError(refusal.status, refusal.message, refusal.code)
    const access = await optionalAccess()
    if (!access?.userId) throw new DomainError(401, "Faça login no Dungeons & Dicas para conectar sua conta.", "UNAUTHENTICATED")
    const body = await parseBody(req, consentRequestSchema)
    if (!body.ok) return body.response
    if (!(await findActiveExternalApp(body.data.app))) throw new DomainError(404, EXTERNAL_APP_TEXTS.unauthorizedDescription, "APP_NOT_AUTHORIZED")
    const consentToken = createConsentToken({ userId: access.userId, realUserId: access.realUserId, clientId: body.data.app, channelId: body.data.channelId, nonce: body.data.nonce })
    return ok({ consentToken }, { headers: { "Cache-Control": "no-store" } })
})
