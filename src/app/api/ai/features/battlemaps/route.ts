import { requireAdminActor } from "@/features/auth/server/actor"
import { parseBody, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { loadBattlemap, saveBattlemap } from "@/features/ai/server/battlemaps"
import { battlemapSettings } from "@/features/ai/battlemaps"
export const GET = withRoute(async () => {
    await requireAdminActor("integrations.ai.view")
    return ok(await loadBattlemap())
})
export const PUT = withRoute(async ({ req }) => {
    const actor = await requireAdminActor("integrations.ai.edit")
    const body = await parseBody(req, battlemapSettings)
    if (!body.ok) return body.response
    return ok(await saveBattlemap(body.data, actor.id))
})
