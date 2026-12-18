import { ok } from "@/lib/api/responses"
import { DomainError, withRoute } from "@/lib/api/route"
import { CLIENT_ID_PATTERN, EXTERNAL_APP_TEXTS } from "@/features/external-apps/constants"
import { getPublicExternalApp } from "@/features/external-apps/server/apps-service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/external-apps/public/[clientId] — nome do app ativo para a página `/conectar` (DND-82). */
export const GET = withRoute<{ clientId: string }>(async ({ params }) => {
    const app = CLIENT_ID_PATTERN.test(params.clientId) ? await getPublicExternalApp(params.clientId) : null
    if (!app) throw new DomainError(404, EXTERNAL_APP_TEXTS.unauthorizedDescription, "APP_NOT_AUTHORIZED")
    return ok(app, { headers: { "Cache-Control": "no-store" } })
})
