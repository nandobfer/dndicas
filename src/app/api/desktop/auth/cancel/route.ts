import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { cancelLogin } from "@/features/desktop/server/login-service"
import { guardLogin, NO_STORE } from "@/features/desktop/server/request-guard"
import { proofSchema } from "@/features/desktop/server/schemas"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/desktop/auth/cancel: encerra a tentativa. Repetir não muda nada. */
export const POST = withRoute(async ({ req }) => {
    guardLogin(req, "cancel")
    const body = await parseBody(req, proofSchema)
    if (!body.ok) return body.response
    await cancelLogin(body.data.reference, body.data.proof)
    return ok({ cancelled: true }, NO_STORE)
})
