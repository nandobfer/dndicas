import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { ok } from "@/lib/api/responses"
import { DomainError, withRoute } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { analyseSchema, autoSchema, distributeSchema, estimateSchema, occurrenceEditSchema } from "../../cast/distribution/schema"
import { castLifeSchema, castPlaceSchema, castPrepareSchema, castRenewSchema, castRewriteSchema, castSuggestionSchema, castUpdateSchema } from "../../cast/schema"
import { missing } from "../access"
import { loadMaster, requireWritable, type Master } from "../materials/access"
import { cancelCast, decideLife, placeCast, prepareCast, renewSlot, reviewCast, rewriteCast, settleSuggestion, updateCast } from "./commands"
import { estimateCast, readCast } from "./queries"

/**
 * `/api/campaigns/[id]/cast/[[...path]]` (DND-135). O elenco é do mestre: `campaigns.play`, vínculo ativo e propriedade da campanha em
 * toda chamada. `If-Match` leva a revisão do participante; `prepare` leva a de cada um no corpo.
 */
const reply = (data: unknown, status = 200) => ok(data, { status, headers: { "Cache-Control": "private, no-store" } })
const uuid = z.uuid()

/** `…/[sessão]/distribution/*` (DND-157): o elenco nas cenas. */
async function distribution(method: string, master: Master, sessionId: string, action: string | undefined, body: () => Promise<unknown>) {
    const { estimateScenes, readDistribution } = await import("./distribution/queries")
    if (method === "GET") {
        if (action) throw missing()
        await import("./distribution/recovery").then(({ resumeDistribution }) => resumeDistribution(sessionId))
        return reply(await readDistribution(master, sessionId))
    }
    if (method !== "POST") throw missing()
    requireWritable(master)
    if (action === "estimate") return reply(await estimateScenes(master, sessionId, estimateSchema.parse(await body()).scenes))
    const { analyse, authoriseAuto, distribute, editOccurrence, stopDistribution } = await import("./distribution/commands")
    if (action === "run") await distribute(master, sessionId, distributeSchema.parse(await body()).sceneId)
    else if (action === "edit") await editOccurrence(master, sessionId, occurrenceEditSchema.parse(await body()))
    else if (action === "analyse") {
        const { scenes, model } = analyseSchema.parse(await body())
        await analyse(master, sessionId, scenes, model)
    } else if (action === "auto") await authoriseAuto(master, sessionId, autoSchema.parse(await body()).model)
    else if (action === "stop") await stopDistribution(master, sessionId)
    else throw missing()
    return reply(await readDistribution(master, sessionId))
}

export const castRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const path = (params as { path?: string[] }).path ?? []
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Simulação de outro usuário nunca abre a preparação de alguém.
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    const master = await loadMaster(params.id, account.id)
    const body = () => req.json().catch(() => null)
    const revision = () => z.coerce.number().int().min(1).parse(req.headers.get("If-Match") ?? undefined)
    try {
        const [first, second, third] = path
        if (!first || path.length > 3) throw missing()
        const sessionId = uuid.parse(first)
        if (second === "distribution") return await distribution(req.method, master, sessionId, third, body)
        if (req.method === "GET") {
            if (second) throw missing()
            await import("./recovery").then(({ resumeCast }) => resumeCast(master.campaignId))
            return reply(await readCast(master, sessionId))
        }
        requireWritable(master)
        if (req.method !== "POST" || !second) throw missing()
        if (!third) {
            if (second === "estimate") return reply(await estimateCast(master, sessionId, castPrepareSchema.parse(await body())))
            if (second === "place") {
                const placed = await placeCast(master, sessionId, castPlaceSchema.parse(await body()))
                return reply({ ...placed, cast: await readCast(master, sessionId) })
            }
            if (second !== "prepare") throw missing()
            await prepareCast(master, sessionId, castPrepareSchema.parse(await body()))
            return reply(await readCast(master, sessionId), 202)
        }
        const id = uuid.parse(second)
        if (third === "update") await updateCast(master, sessionId, id, revision(), castUpdateSchema.parse(await body()))
        else if (third === "cancel") await cancelCast(master, sessionId, id)
        else if (third === "rewrite") await rewriteCast(master, sessionId, id, revision(), castRewriteSchema.parse(await body()))
        else if (third === "renew") await renewSlot(master, sessionId, id, revision(), castRenewSchema.parse(await body()).slot)
        else if (third === "suggestion") await settleSuggestion(master, sessionId, id, revision(), castSuggestionSchema.parse(await body()).accept)
        else if (third === "life") await decideLife(master, sessionId, id, revision(), castLifeSchema.parse(await body()))
        else if (third === "review") await reviewCast(master, sessionId, id, revision())
        else throw missing()
        return reply(await readCast(master, sessionId))
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, error.issues[0]?.code === "custom" || /[.!]$/.test(error.issues[0]?.message ?? "") ? error.issues[0]!.message : "Confira os dados e tente novamente.")
        // Só o tipo do erro: a mensagem pode citar o roteiro ou a ficha.
        logger.warn({ reason: (error as Error)?.name, code: (error as { code?: unknown })?.code, method: req.method, section: path[2] ?? path[1] }, "Falha no elenco da sessão")
        throw new DomainError(502, "Elenco indisponível. Tente novamente.")
    }
})
