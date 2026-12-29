import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { startLogin } from "@/features/desktop/server/login-service"
import { guardLogin, NO_STORE } from "@/features/desktop/server/request-guard"
import { startSchema } from "@/features/desktop/server/schemas"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/desktop/auth/start: abre uma tentativa de login externo do Dndicas Desktop (DND-193). */
export const POST = withRoute(async ({ req }) => {
    guardLogin(req, "start")
    const body = await parseBody(req, startSchema)
    if (!body.ok) return body.response
    return ok(await startLogin(body.data.challenge), NO_STORE)
})
