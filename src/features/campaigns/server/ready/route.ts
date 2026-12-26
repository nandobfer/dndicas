import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { ok } from "@/lib/api/responses"
import { DomainError, withRoute } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { pendingOf } from "../../ready/rules"
import { readyCheckSchema, readyEstimateSchema, readyStartSchema } from "../../ready/schema"
import { missing } from "../access"
import { loadMaster, requireWritable } from "../materials/access"
import { sessionUsable } from "../oneshot/milestone"
import { cancelReady, checkItem, startReady } from "./commands"
import { estimateReady, readReady } from "./queries"
import { resumeReady } from "./recovery"

/**
 * `/api/campaigns/[id]/ready/[sessionId]/[[...action]]` (DND-138). A conferência é do mestre: `campaigns.play`, vínculo ativo e
 * propriedade da campanha em toda chamada. `X-Operation` identifica a rodada: repetir o pedido não começa outra.
 */
const reply = (data: unknown, status = 200) => ok(data, { status, headers: { "Cache-Control": "private, no-store" } })
const uuid = z.uuid()

export const readyRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const path = (params as { path?: string[] }).path ?? []
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Simulação de outro usuário nunca abre a preparação de alguém.
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    const master = await loadMaster(params.id, account.id)
    const body = () => req.json().catch(() => null)
    const operation = () => uuid.parse(req.headers.get("X-Operation"))
    try {
        const [first, action] = path
        if (!first || path.length > 2) throw missing()
        const sessionId = uuid.parse(first)
        if (req.method === "GET") {
            if (action) throw missing()
            const ready = await readReady(master, sessionId)
            await resumeReady(sessionId)
            if (!pendingOf(ready.items).length) await sessionUsable(master)
            return reply(ready)
        }
        if (req.method !== "POST" || !action) throw missing()
        requireWritable(master)
        if (action === "estimate") return reply(await estimateReady(master, sessionId, readyEstimateSchema.parse(await body())))
        if (action === "check") await checkItem(master, sessionId, readyCheckSchema.parse(await body()))
        else if (action === "start") await startReady(master, sessionId, operation(), readyStartSchema.parse(await body()))
        else if (action === "cancel") await cancelReady(master, sessionId, operation())
        else throw missing()
        const ready = await readReady(master, sessionId)
        if (!pendingOf(ready.items).length) await sessionUsable(master)
        return reply(ready, action === "start" ? 202 : 200)
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, /[.!]$/.test(error.issues[0]?.message ?? "") ? error.issues[0]!.message : "Confira os dados e tente novamente.")
        // Só o tipo do erro: a mensagem pode citar o roteiro.
        logger.warn({ reason: (error as Error)?.name, code: (error as { code?: unknown })?.code, method: req.method, section: path[1] }, "Falha na conferência da sessão")
        throw new DomainError(502, "A conferência está indisponível. Tente novamente.")
    }
})
