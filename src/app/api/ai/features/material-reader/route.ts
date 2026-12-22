import { requireAdminActor } from "@/features/auth/server/actor"
import { parseBody, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { materialReaderDto, saveMaterialReader } from "@/features/ai/server/material-reader"
import { materialReaderSettings } from "@/features/ai/material-reader"

export const GET = withRoute(async () => {
    await requireAdminActor("integrations.ai.view")
    return ok(await materialReaderDto())
})
export const PUT = withRoute(async ({ req }) => {
    const actor = await requireAdminActor("integrations.ai.edit")
    const body = await parseBody(req, materialReaderSettings)
    if (!body.ok) return body.response
    return ok(await saveMaterialReader(body.data, actor.id))
})
