import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { loginStatus } from "@/features/desktop/server/login-service"
import { guardLogin, NO_STORE } from "@/features/desktop/server/request-guard"
import { proofSchema } from "@/features/desktop/server/schemas"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/desktop/auth/status: estado da tentativa, para quem tem a prova. POST para a prova não ir na URL. */
export const POST = withRoute(async ({ req }) => {
    guardLogin(req, "status")
    const body = await parseBody(req, proofSchema)
    if (!body.ok) return body.response
    return ok({ status: await loginStatus(body.data.reference, body.data.proof) }, NO_STORE)
})
