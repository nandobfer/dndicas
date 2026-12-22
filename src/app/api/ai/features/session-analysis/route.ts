import { requireAdminActor } from "@/features/auth/server/actor"
import { parseBody, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { sessionAnalysisDto, saveSessionAnalysis } from "@/features/ai/server/session-analysis"
import { sessionAnalysisSettings } from "@/features/ai/session-analysis"
export const GET = withRoute(async () => {
    await requireAdminActor("integrations.ai.view")
    return ok(await sessionAnalysisDto())
})
export const PUT = withRoute(async ({ req }) => {
    const actor = await requireAdminActor("integrations.ai.edit")
    const body = await parseBody(req, sessionAnalysisSettings)
    if (!body.ok) return body.response
    return ok(await saveSessionAnalysis(body.data, actor.id))
})
