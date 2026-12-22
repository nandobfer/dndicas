import { z } from "zod"
import { created, ok } from "@/lib/api/responses"
import { DomainError, withRoute } from "@/lib/api/route"
import { createOpexSessionSchema, updateOpexSessionSchema } from "@/features/opex-agent/schemas"
import { interruptSession, sendMessage } from "@/features/opex-agent/server/runner"
import { actorIdOf } from "@/features/opex-agent/server/scope"
import { createSession, deleteSession, getSessionDetail, listSessions, updateSession } from "@/features/opex-agent/server/sessions"
import { getOpexStatus } from "@/features/opex-agent/server/status"
import { openSessionStream } from "@/features/opex-agent/server/stream"
import { missing } from "../access"
import { campaignJournalScope } from "./agent-scope"
import { journalAccount } from "./route"

/**
 * `/api/campaigns/[id]/journal/agent/[[...path]]` (DND-102): o chat do Agente Opex preso ao usuário e à campanha. Só
 * status, sessões, mensagens (só texto: sem arquivos), stream e interrupção; não há jobs, arquivos nem ações. Cada pedido
 * revalida `campaigns.play`, `campaigns.journal.agent` e o vínculo; a sessão de outra campanha ou do Opex global = 404.
 */
// O chat comum manda `fileIds` (vazio); aqui não há arquivos.
const messageSchema = z.strictObject({ text: z.string().trim().min(1, "Escreva uma mensagem").max(20000, "Mensagem longa demais"), fileIds: z.array(z.string()).max(0, "O agente do diário não recebe arquivos.").optional() })

async function scopeOf(campaignId: string) {
    const actor = await journalAccount()
    return campaignJournalScope(campaignId.toLowerCase(), actor)
}

const json = async (req: Request) => (await req.json().catch(() => null)) ?? {}

export const journalAgentRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const path = (params as { path?: string[] }).path ?? []
    const [first, sessionId, action, extra] = path
    const method = req.method
    const scope = await scopeOf(params.id)
    const actorId = actorIdOf(scope)
    if (extra !== undefined) throw missing()

    if (first === "status" && !sessionId && method === "GET") return ok(await getOpexStatus(scope))
    if (first !== "sessions") throw missing()
    if (!sessionId) {
        if (method === "GET") return ok(await listSessions(scope))
        if (method === "POST") {
            const body = createOpexSessionSchema.safeParse(await json(req))
            if (!body.success) throw new DomainError(400, body.error.issues[0]?.message ?? "Confira a mensagem.")
            const session = await createSession(actorId, scope)
            const message = body.data.text ? await sendMessage(session.id, { text: body.data.text }, actorId, scope) : null
            return created({ session, message })
        }
        throw missing()
    }
    if (!action) {
        if (method === "GET") return ok(await getSessionDetail(sessionId, scope))
        if (method === "PATCH") {
            const body = updateOpexSessionSchema.safeParse(await json(req))
            if (!body.success) throw new DomainError(400, body.error.issues[0]?.message ?? "Nada para alterar.")
            return ok(await updateSession(sessionId, body.data, actorId, scope))
        }
        if (method === "DELETE") {
            await deleteSession(sessionId, actorId, scope)
            return ok({ id: sessionId })
        }
        throw missing()
    }
    if (action === "messages" && method === "POST") {
        const body = messageSchema.safeParse(await json(req))
        if (!body.success) throw new DomainError(400, body.error.issues[0]?.message ?? "Confira a mensagem.")
        return created(await sendMessage(sessionId, { text: body.data.text }, actorId, scope))
    }
    if (action === "stream" && method === "GET") return openSessionStream(sessionId, req.signal, scope)
    if (action === "interrupt" && method === "POST") {
        await interruptSession(sessionId, scope)
        return ok({ id: sessionId })
    }
    throw missing()
})
