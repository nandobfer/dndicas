import { z } from "zod"
import { withRoute, parseBody, DomainError } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { authorizeCall } from "@/features/campaigns/server/call/authorization"
import { mutePlayer } from "@/features/campaigns/server/call/moderation"
const body = z.strictObject({ memberId: z.string().regex(/^[a-f\d]{24}$/i), accessVersion: z.int().positive() })
const handle = withRoute<{ id: string }>(async ({ req, params }) => {
    try {
        const actor = await authorizeCall(req)
        const input = await parseBody(req, body)
        if (!input.ok) return input.response
        await mutePlayer(params.id, actor.user, input.data.memberId, input.data.accessVersion, async () => {
            const fresh = await authorizeCall(req)
            if (fresh.user !== actor.user || fresh.sessionVersion !== actor.sessionVersion)
                throw new DomainError(403, "Confira seu acesso.")
        })
        return ok({ muted: true })
    } catch (e) {
        if (e instanceof DomainError) throw e
        throw new DomainError(503, "Confira a conexão do participante e tente silenciar novamente.")
    }
})
export async function POST(...args: Parameters<typeof handle>) {
    const response = await handle(...args)
    response.headers.set("Cache-Control", "private, no-store")
    return response
}
