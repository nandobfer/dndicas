import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { ok } from "@/lib/api/responses"
import { DomainError, withRoute } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { oneShotBudgetSchema, oneShotEstimateSchema, oneShotStartSchema } from "../../oneshot/schema"
import { missing } from "../access"
import { loadMaster, requireWritable } from "../materials/access"
import { cancelOneShot, continueOneShot, setBudget, startOneShot } from "./commands"
import { estimateOneShot, readOneShot } from "./queries"
import { resumeOneShot } from "./recovery"

/**
 * `/api/campaigns/[id]/oneshot/[[...action]]` (DND-174). A preparação é do mestre: `campaigns.play`, vínculo ativo e propriedade da
 * campanha em toda chamada. `X-Operation` identifica a rodada: repetir o pedido não começa outra.
 */
const reply = (data: unknown, status = 200) => ok(data, { status, headers: { "Cache-Control": "private, no-store" } })

export const oneShotRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const path = (params as { action?: string[] }).action ?? []
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Simulação de outro usuário nunca abre a preparação de alguém.
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    const master = await loadMaster(params.id, account.id)
    const body = () => req.json().catch(() => null)
    const operation = () => z.uuid().parse(req.headers.get("X-Operation"))
    const [action] = path
    try {
        if (path.length > 1) throw missing()
        if (req.method === "GET") {
            if (action) throw missing()
            const data = await readOneShot(master)
            // A aventura da biblioteca não tem rodada: abrir só lê (DND-182).
            if (master.kind !== "adventure") await resumeOneShot(master.campaignId)
            return reply(data)
        }
        if (req.method !== "POST" || !action) throw missing()
        requireWritable(master)
        if (action === "estimate") return reply(await estimateOneShot(master, oneShotEstimateSchema.parse(await body())))
        if (action === "start") await startOneShot(master, operation(), oneShotStartSchema.parse(await body()))
        else if (action === "continue") await continueOneShot(master, operation())
        else if (action === "budget") await setBudget(master, operation(), oneShotBudgetSchema.parse(await body()))
        else if (action === "cancel") await cancelOneShot(master, operation())
        else throw missing()
        return reply(await readOneShot(master), action === "start" ? 202 : 200)
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, /[.!]$/.test(error.issues[0]?.message ?? "") ? error.issues[0]!.message : "Confira os dados e tente novamente.")
        // Só o tipo do erro: a mensagem pode citar a ideia do mestre.
        logger.warn({ reason: (error as Error)?.name, code: (error as { code?: unknown })?.code, method: req.method, section: action }, "Falha na preparação da one-shot")
        throw new DomainError(502, "A preparação da one-shot está indisponível. Tente novamente.")
    }
})
