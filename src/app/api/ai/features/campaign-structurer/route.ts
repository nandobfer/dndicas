import { requireAdminActor } from "@/features/auth/server/actor"
import { parseBody, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { campaignStructurerDto, saveCampaignStructurer } from "@/features/ai/server/campaign-structurer"
import { campaignStructurerSettings } from "@/features/ai/campaign-structurer"

export const GET = withRoute(async () => {
    await requireAdminActor("integrations.ai.view")
    return ok(await campaignStructurerDto())
})
export const PUT = withRoute(async ({ req }) => {
    const actor = await requireAdminActor("integrations.ai.edit")
    const body = await parseBody(req, campaignStructurerSettings)
    if (!body.ok) return body.response
    return ok(await saveCampaignStructurer(body.data, actor.id))
})
