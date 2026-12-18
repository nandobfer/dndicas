import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { EXTERNAL_APPS_EDIT_PERMISSION } from "@/features/external-apps/constants"
import { regenerateExternalAppSecret } from "@/features/external-apps/server/apps-service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/external-apps/admin/[id]/secret — regenera a credencial; a anterior deixa de valer. */
export const POST = withRoute<{ id: string }>(async ({ params }) => {
    const actor = await requirePermissionActor(EXTERNAL_APPS_EDIT_PERMISSION)
    return ok(await regenerateExternalAppSecret(params.id, actor.id), { headers: { "Cache-Control": "no-store" } })
})
