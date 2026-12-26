import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { logger } from "@/lib/logger"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { clueOptionsSchema, routeChooseSchema, routeCommandSchema, routeEstimateSchema, routeStartSchema, routeStopSchema } from "../../session-routes/schema"
import { missing } from "../access"
import { loadMaster, requireWritable } from "../materials/access"
import { StageError } from "../structure/job"
import { chooseRoute } from "./choose"
import { commandRoute } from "./commands"
import { startClueOptions, startRoute, stopRoute } from "./draft"
import { estimateRoute, readRoutes } from "./queries"

/**
 * `/api/campaigns/[id]/session-routes/[sessionId]/[[...action]]` (DND-175). Os caminhos são do mestre: `campaigns.play`, vínculo ativo e
 * propriedade em toda chamada. `If-Match` leva a revisão dos caminhos ao mudar ou escolher; zero, enquanto nada foi gravado.
 */
const reply = (data: unknown, status = 200) => ok(data, { status, headers: { "Cache-Control": "private, no-store" } })

export const sessionRoutesRoute = withRoute<{ id: string; sessionId: string }>(async ({ req, params }) => {
    const [action, extra] = (params as { action?: string[] }).action ?? []
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Simulação de outro usuário nunca abre a preparação de alguém.
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    const master = await loadMaster(params.id, account.id)
    const body = () => req.json().catch(() => null)
    const revision = () => z.string().regex(/^\d{1,9}$/).transform(Number).parse(req.headers.get("If-Match") ?? undefined)

    try {
        const id = z.uuid().parse(params.sessionId)
        if (extra) throw missing()
        if (req.method === "GET") {
            if (action) throw missing()
            return reply(await readRoutes(master, id))
        }
        requireWritable(master)
        if (req.method !== "POST") throw missing()
        if (action === "estimate") return reply(await estimateRoute(master, id, routeEstimateSchema.parse(await body())))
        if (action === "start") await startRoute(master, id, routeStartSchema.parse(await body()))
        else if (action === "clue-options") await startClueOptions(master, id, clueOptionsSchema.parse(await body()))
        else if (action === "stop") await stopRoute(master, id, routeStopSchema.parse(await body()).operation)
        else if (action === "choose") await chooseRoute(master, id, revision(), routeChooseSchema.parse(await body()).route)
        else if (action === "edit") await commandRoute(master, id, revision(), routeCommandSchema.parse(await body()))
        else throw missing()
        return reply(await readRoutes(master, id), action === "start" || action === "clue-options" ? 202 : 200)
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof StageError && error.code === "size") throw new DomainError(400, "O roteiro é grande demais para um pedido só. Monte este caminho à mão ou divida a sessão.", "ROUTE_SIZE")
        if (error instanceof z.ZodError) throw new DomainError(400, error.issues[0]?.code === "custom" || /[.!]$/.test(error.issues[0]?.message ?? "") ? error.issues[0]!.message : "Confira os dados e tente novamente.")
        // Só o tipo do erro: a mensagem pode citar o roteiro.
        logger.warn({ reason: (error as Error)?.name, code: (error as { code?: unknown })?.code, method: req.method, section: action }, "Falha nos caminhos da sessão")
        throw new DomainError(502, "Caminhos da sessão indisponíveis. Tente novamente.")
    }
})
