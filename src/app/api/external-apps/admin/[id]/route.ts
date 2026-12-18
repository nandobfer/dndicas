import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { EXTERNAL_APPS_EDIT_PERMISSION } from "@/features/external-apps/constants"
import { updateExternalAppSchema } from "@/features/external-apps/schemas"
import { updateExternalApp } from "@/features/external-apps/server/apps-service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** PATCH /api/external-apps/admin/[id] — nome, origens e ativo (desativar substitui a exclusão). */
export const PATCH = withRoute<{ id: string }>(async ({ req, params }) => {
    const actor = await requirePermissionActor(EXTERNAL_APPS_EDIT_PERMISSION)
    const body = await parseBody(req, updateExternalAppSchema)
    if (!body.ok) return body.response
    return ok(await updateExternalApp(params.id, body.data, actor.id))
})
