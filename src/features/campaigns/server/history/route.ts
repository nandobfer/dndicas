import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { logger } from "@/lib/logger"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { historyApproveSchema, historyCommandSchema, historyStartSchema, historyWithdrawSchema } from "../../history/schema"
import { missing } from "../access"
import { requirePlayable } from "../adventures/playable"
import { loadMaster } from "../materials/access"
import { approveItems } from "./apply"
import { cancelHistory, commandHistory, retryHistory, startFuture, startHistory } from "./commands"
import { estimateHistory, readChoices, readHistory } from "./queries"
import { withdrawBatch, withdrawItem } from "./withdraw"

/**
 * `/api/campaigns/[id]/history/[[...path]]` (DND-145). A reconstrução é do mestre: `campaigns.play`, vínculo ativo e propriedade da
 * campanha em toda chamada (o `*` do Perfix não dá acesso). `If-Match` leva a revisão da rodada; cada item leva a dele no corpo, e
 * `X-Operation` identifica a aprovação inteira: o mesmo pedido repetido não grava de novo.
 */
const reply = (data: unknown, status = 200) => ok(data, { status, headers: { "Cache-Control": "private, no-store" } })

export const historyRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const path = (params as { path?: string[] }).path ?? []
    const [section] = path
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Simulação de outro usuário nunca abre a preparação de alguém.
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    const master = await loadMaster(params.id, account.id)
    if (path.length > 1) throw missing()
    const body = () => req.json().catch(() => null)
    const revision = () => z.coerce.number().int().min(0).parse(req.headers.get("If-Match") ?? undefined)

    try {
        if (req.method === "GET") {
            if (section === "sources") return reply(await readChoices(master))
            if (section) throw missing()
            await import("./recovery").then(({ resumeHistory }) => resumeHistory(master.campaignId))
            return reply(await readHistory(master))
        }
        // Reconstruir o que o grupo viveu é de uma campanha: uma aventura não tem partidas.
        requirePlayable(master)
        if (req.method !== "POST") throw missing()
        switch (section) {
            case "estimate":
                return reply(await estimateHistory(master, historyStartSchema.parse(await body())))
            case "start":
                await startHistory(master, revision(), historyStartSchema.parse(await body()))
                break
            case "future":
                await startFuture(master, revision())
                break
            case "retry":
                await retryHistory(master, revision())
                break
            case "cancel":
                await cancelHistory(master)
                break
            case "commands":
                await commandHistory(master, historyCommandSchema.parse(await body()))
                break
            case "approve": {
                const operation = z.uuid().parse(req.headers.get("X-Operation"))
                const result = await approveItems(master, historyApproveSchema.parse(await body()), operation)
                return reply({ result, history: await readHistory(master) })
            }
            case "withdraw": {
                const input = historyWithdrawSchema.parse(await body())
                const result = "batch" in input ? await withdrawBatch(master, input.batch) : await withdrawItem(master, input.item)
                return reply({ result, history: await readHistory(master) })
            }
            default:
                throw missing()
        }
        return reply(await readHistory(master))
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, /[.!]$/.test(error.issues[0]?.message ?? "") ? error.issues[0]!.message : "Confira os dados e tente novamente.")
        // Só o tipo do erro: a mensagem pode citar um trecho das fontes.
        logger.warn({ reason: (error as Error)?.name, code: (error as { code?: unknown })?.code, method: req.method, section }, "Falha na reconstrução do histórico")
        throw new DomainError(502, "Histórico indisponível. Tente novamente.")
    }
})
