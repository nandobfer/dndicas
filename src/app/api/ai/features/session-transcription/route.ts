import { requireAdminActor } from "@/features/auth/server/actor"
import { parseBody, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { sessionTranscriptionDto, saveSessionTranscription } from "@/features/ai/server/session-transcription"
import { sessionTranscriptionSettings } from "@/features/ai/session-transcription"
export const GET = withRoute(async () => {
    await requireAdminActor("integrations.ai.view")
    return ok(await sessionTranscriptionDto())
})
export const PUT = withRoute(async ({ req }) => {
    const actor = await requireAdminActor("integrations.ai.edit")
    const body = await parseBody(req, sessionTranscriptionSettings)
    if (!body.ok) return body.response
    return ok(await saveSessionTranscription(body.data, actor.id))
})
