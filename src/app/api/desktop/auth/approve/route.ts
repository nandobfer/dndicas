import { ok } from "@/lib/api/responses"
import { DomainError, parseBody, withRoute } from "@/lib/api/route"
import { approveLogin, denyLogin } from "@/features/desktop/server/login-service"
import { clearDesktopIdentity, confirms, desktopIdentity, simulating } from "@/features/desktop/server/oauth"
import { guardLogin, NO_STORE } from "@/features/desktop/server/request-guard"
import { decisionSchema } from "@/features/desktop/server/schemas"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/desktop/auth/approve: decisão da pessoa no navegador, com a conta Google escolhida para esta tentativa. */
export const POST = withRoute(async ({ req }) => {
    guardLogin(req, "approve")
    const body = await parseBody(req, decisionSchema)
    if (!body.ok) return body.response
    if (await simulating()) throw new DomainError(403, "Encerre o \"Visualizar como\" antes de entrar no Dndicas Desktop.", "SIMULATED_IDENTITY")
    const identity = await desktopIdentity()
    if (!identity) throw new DomainError(401, "Entre com o Google de novo para confirmar.", "UNAUTHENTICATED")
    const { reference, decision, confirmation } = body.data
    if (!(await confirms(confirmation, reference, identity))) throw new DomainError(409, "O login com o Google mudou em outra aba ou esta confirmação venceu. Recarregue a página e confira a conta.", "IDENTITY_CHANGED")
    if (decision === "approve") await approveLogin(reference, identity.id)
    else await denyLogin(reference, identity.id)
    return clearDesktopIdentity(ok({ decision }, NO_STORE))
})
