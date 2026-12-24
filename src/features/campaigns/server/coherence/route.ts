import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { ok } from "@/lib/api/responses"
import { DomainError, withRoute } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { checkSchema, decisionSchema, forwardSchema, simulationSchema } from "../../coherence/schema"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { missing } from "../access"
import { loadMaster, requireWritable } from "../materials/access"
import { forward } from "./forward"
import { readCoherence, readSimulationArea } from "./queries"
import { analyze, stop } from "./queue"
import { check, decide } from "./review"
import { closeSimulation, openSimulation } from "./simulation"

/**
 * `/api/campaigns/[id]/coherence/[[...path]]` (DND-143). Só do mestre: `campaigns.play`, vínculo ativo e propriedade da campanha em toda
 * chamada (o `*` do Perfix não dá acesso). `If-Match` leva a revisão da rodada ou da hipótese; `X-Operation` identifica o pedido à IA.
 *
 * - `GET /` achados · `POST check`, `decide`, `forward`, `analyze`, `stop`
 * - `GET|PUT|DELETE simulation` · `POST simulation/analyze`
 */
const reply = (data: unknown, status = 200) => ok(data, { status, headers: { "Cache-Control": "private, no-store" } })

export const coherenceRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const path = (params as { path?: string[] }).path ?? []
    const route = `${req.method} ${path.join("/")}`.trim()
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Simulação de outro usuário nunca abre a preparação de alguém.
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    const master = await loadMaster(params.id, account.id)
    const body = () => req.json().catch(() => null)
    const revision = () => z.coerce.number().int().min(0).parse(req.headers.get("If-Match") ?? undefined)
    const operation = () => z.uuid().parse(req.headers.get("X-Operation"))

    try {
        if (req.method === "GET") {
            if (path.length && route !== "GET simulation") throw missing()
            await import("./recovery").then(({ resumeCoherence }) => resumeCoherence(master.campaignId))
            return reply(path.length ? await readSimulationArea(master) : await readCoherence(master))
        }
        requireWritable(master)
        if (route === "PUT simulation") await openSimulation(master, revision(), simulationSchema.parse(await body()))
        else if (route === "DELETE simulation") await closeSimulation(master, revision())
        else if (route === "POST simulation/analyze") await analyze(master, revision(), operation(), true)
        else if (route === "POST analyze") await analyze(master, revision(), operation(), false)
        else if (route === "POST stop") await stop(master)
        else if (route === "POST check") await check(master, checkSchema.parse((await body()) ?? {}))
        else if (route === "POST decide") await decide(master, decisionSchema.parse(await body()))
        else if (route === "POST forward") await forward(master, forwardSchema.parse(await body()))
        else throw missing()
        const status = route.endsWith("analyze") ? 202 : 200
        // Encaminhar serve às duas telas: cada uma relê a sua.
        return reply(path[0] === "simulation" ? await readSimulationArea(master) : await readCoherence(master), status)
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, /[.!]$/.test(error.issues[0]?.message ?? "") ? error.issues[0]!.message : "Confira os dados e tente novamente.")
        // Só o tipo do erro: a mensagem pode citar um segredo ou a hipótese.
        logger.warn({ reason: (error as Error)?.name, code: (error as { code?: unknown })?.code, method: req.method, section: path[0] }, "Falha na coerência da campanha")
        throw new DomainError(502, "Verificação indisponível. Tente novamente.")
    }
})
