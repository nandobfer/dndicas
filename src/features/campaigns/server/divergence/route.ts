import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { logger } from "@/lib/logger"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { divergenceAutoSchema, matchDecisionSchema, verdictDecisionSchema } from "../../divergence/schema"
import { missing } from "../access"
import { loadMaster, requireWritable } from "../materials/access"
import { readDivergences } from "./queries"
import { analyze, setAuto } from "./queue"
import { decideMatch, decideVerdict } from "./review"

/**
 * `/api/campaigns/[id]/divergences/[[...path]]` (DND-133). Só do mestre: `campaigns.play`, vínculo ativo e propriedade da campanha em
 * toda chamada (o `*` do Perfix não dá acesso). `If-Match` leva a revisão da decisão ou da análise (0 quando ainda não existe), e
 * `X-Operation` identifica a decisão.
 */
const reply = (data: unknown, status = 200) => ok(data, { status, headers: { "Cache-Control": "private, no-store" } })

export const divergencesRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const path = ((params as { path?: string[] }).path ?? []).join("/")
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Simulação de outro usuário nunca abre a preparação de alguém.
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    const master = await loadMaster(params.id, account.id)
    const body = () => req.json().catch(() => null)
    const revision = () => z.coerce.number().int().min(0).parse(req.headers.get("If-Match") ?? undefined)
    const operation = () => z.uuid().parse(req.headers.get("X-Operation"))

    try {
        if (req.method === "GET") {
            if (path) throw missing()
            await import("./recovery").then(({ resumeDivergences }) => resumeDivergences(master.campaignId))
            return reply(await readDivergences(master))
        }
        requireWritable(master)
        if (path === "analyze") await analyze(master, revision())
        else if (path === "auto") await setAuto(master, revision(), divergenceAutoSchema.parse(await body()).auto)
        else if (path === "matches") await decideMatch(master, revision(), operation(), matchDecisionSchema.parse(await body()))
        else if (path === "verdicts") await decideVerdict(master, revision(), operation(), verdictDecisionSchema.parse(await body()))
        else throw missing()
        return reply(await readDivergences(master), path === "analyze" ? 202 : 200)
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, "Confira os dados e tente novamente.")
        // Só o tipo do erro: a mensagem pode citar o plano ou um fato da história.
        logger.warn({ reason: (error as Error)?.name, code: (error as { code?: unknown })?.code, method: req.method, section: path }, "Falha nas divergências da campanha")
        throw new DomainError(502, "Comparação indisponível. Tente novamente.")
    }
})
