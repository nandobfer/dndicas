import { withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { CAMPAIGNS_PLAY_PERMISSION } from "@/features/campaigns/constants"
import { lobbyPresence } from "@/features/campaigns/server/presence"

export const dynamic = "force-dynamic"

export const GET = withRoute<{ id: string }>(async ({ params }) => {
    const actor = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    return ok(await lobbyPresence(params.id, actor.id), { headers: { "Cache-Control": "private, no-store" } })
})
