import { ok } from "@/lib/api/responses"
import { DomainError, parseBody, withRoute } from "@/lib/api/route"
import { optionalAccess } from "@/features/perfix/server/auth"
import { handoffRequestSchema } from "@/features/external-apps/schemas"
import { publishExternalAppHandoff } from "@/features/external-apps/server/handoff-service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * POST /api/external-apps/handoff — chamado pela página `/conectar` depois da confirmação: audita a autorização (com o
 * administrador real em "Visualizar como") e publica o token de handoff no canal do app (DND-82). Exige sessão;
 * usuário inativo e simulação inválida já viram visitante no `optionalAccess`.
 */
export const POST = withRoute(async ({ req }) => {
    const access = await optionalAccess()
    if (!access?.userId) throw new DomainError(401, "Faça login no Dungeons & Dicas para conectar sua conta.", "UNAUTHENTICATED")
    const body = await parseBody(req, handoffRequestSchema)
    if (!body.ok) return body.response
    const result = await publishExternalAppHandoff({
        authorizer: { userId: access.userId, realUserId: access.realUserId, simulation: access.dto.simulation },
        clientId: body.data.app,
        channelId: body.data.channelId,
        nonce: body.data.nonce,
    })
    return ok(result)
})
