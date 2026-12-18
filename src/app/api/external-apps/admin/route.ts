import { created, ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { EXTERNAL_APPS_EDIT_PERMISSION, EXTERNAL_APPS_VIEW_PERMISSION } from "@/features/external-apps/constants"
import { createExternalAppSchema } from "@/features/external-apps/schemas"
import { createExternalApp, listExternalApps } from "@/features/external-apps/server/apps-service"
import { isAppVaultConfigured } from "@/features/external-apps/server/credentials"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const NO_STORE = { "Cache-Control": "no-store" }

/** GET /api/external-apps/admin — apps cadastrados (sem credencial) e se o cofre está configurado. */
export const GET = withRoute(async () => {
    await requirePermissionActor(EXTERNAL_APPS_VIEW_PERMISSION)
    return ok({ apps: await listExternalApps(), vaultConfigured: isAppVaultConfigured() })
})

/** POST /api/external-apps/admin — cadastra um app; a credencial vem na resposta. */
export const POST = withRoute(async ({ req }) => {
    const actor = await requirePermissionActor(EXTERNAL_APPS_EDIT_PERMISSION)
    const body = await parseBody(req, createExternalAppSchema)
    if (!body.ok) return body.response
    const result = await createExternalApp(body.data, actor.id)
    const response = created(result)
    response.headers.set("Cache-Control", NO_STORE["Cache-Control"])
    return response
})
