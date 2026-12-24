import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { logger } from "@/lib/logger"
import { arcOutcomeSchema, arcsAutoSchema, arcStepSchema, calendarSchema, clockSchema, ideaDropSchema, ideasSchema, manualMoveSchema, reviewSchema, spanSchema, storyDateSchema } from "../../arcs/schema"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { missing } from "../access"
import { loadMaster, requireWritable, type Master } from "../materials/access"
import { removeDate, removeSpan, saveCalendar, saveDate, saveSpan } from "./calendar"
import { removeClock, saveClock } from "./clocks"
import { readArcsArea } from "./queries"
import { analyzeArcs, dropIdea, setArcsAuto } from "./queue"
import { endArc, markStep, moveByHand, review } from "./review"

/**
 * `/api/campaigns/[id]/arcs/[[...path]]` (DND-141). Só do mestre: `campaigns.play`, vínculo ativo e propriedade da campanha em toda
 * chamada (o `*` do Perfix não dá acesso). `If-Match` leva a revisão do que muda, `X-Operation` identifica o pedido, e quem cria escolhe o id.
 *
 * - `GET /` tudo da área · `PUT calendar`
 * - `PUT|DELETE spans/[id]`, `dates/[id]`, `clocks/[id]` (`PUT` sem `If-Match` cria)
 * - `POST review`, `moves`, `steps`, `outcome` · `POST analyze`, `ideas`, `idea-drop`, `auto`
 */
const reply = (data: unknown, status = 200) => ok(data, { status, headers: { "Cache-Control": "private, no-store" } })
const uuid = z.uuid()

type Save = (master: Master, id: string, revision: number | null, operation: string, body: unknown) => Promise<void>
type Remove = (master: Master, id: string, revision: number, operation: string) => Promise<void>
const RECORDS: Record<string, { save: Save; remove: Remove }> = {
    spans: { save: (master, id, revision, operation, body) => saveSpan(master, id, revision, operation, spanSchema.parse(body)), remove: removeSpan },
    dates: { save: (master, id, revision, operation, body) => saveDate(master, id, revision, operation, storyDateSchema.parse(body)), remove: removeDate },
    clocks: { save: (master, id, revision, operation, body) => saveClock(master, id, revision, operation, clockSchema.parse(body)), remove: removeClock },
}

export const arcsRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const path = (params as { path?: string[] }).path ?? []
    const [first, second] = path
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Simulação de outro usuário nunca abre a preparação de alguém.
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    const master = await loadMaster(params.id, account.id)
    const body = () => req.json().catch(() => null)
    const match = req.headers.get("If-Match")
    const revision = () => z.coerce.number().int().min(0).parse(match ?? undefined)
    const operation = () => uuid.parse(req.headers.get("X-Operation"))

    try {
        if (path.length > 2) throw missing()
        if (req.method === "GET") {
            if (first) throw missing()
            await import("./recovery").then(({ resumeArcs }) => resumeArcs(master.campaignId))
            return reply(await readArcsArea(master))
        }
        requireWritable(master)
        const record = Object.hasOwn(RECORDS, first ?? "") ? RECORDS[first!] : undefined
        if (record && second) {
            const id = uuid.parse(second)
            if (req.method === "PUT") await record.save(master, id, match === null ? null : revision(), operation(), await body())
            else if (req.method === "DELETE") await record.remove(master, id, revision(), operation())
            else throw missing()
            return reply(await readArcsArea(master))
        }
        if (second) throw missing()
        const route = `${req.method} ${first ?? ""}`
        if (route === "PUT calendar") await saveCalendar(master, revision(), operation(), calendarSchema.parse(await body()))
        else if (route === "POST review") await review(master, operation(), reviewSchema.parse(await body()))
        else if (route === "POST moves") await moveByHand(master, operation(), manualMoveSchema.parse(await body()))
        else if (route === "POST steps") await markStep(master, operation(), arcStepSchema.parse(await body()))
        else if (route === "POST outcome") await endArc(master, operation(), arcOutcomeSchema.parse(await body()))
        else if (route === "POST analyze") await analyzeArcs(master, revision())
        else if (route === "POST ideas") await analyzeArcs(master, revision(), ideasSchema.parse(await body()).arcId)
        else if (route === "POST idea-drop") {
            const { arcId, ideaId } = ideaDropSchema.parse(await body())
            await dropIdea(master, arcId, ideaId)
        } else if (route === "POST auto") await setArcsAuto(master, revision(), arcsAutoSchema.parse(await body()).auto)
        else throw missing()
        return reply(await readArcsArea(master), first === "analyze" || first === "ideas" ? 202 : 200)
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, /[.!]$/.test(error.issues[0]?.message ?? "") ? error.issues[0]!.message : "Confira os dados e tente novamente.")
        // Só o tipo do erro: a mensagem pode citar um plano secreto.
        logger.warn({ reason: (error as Error)?.name, code: (error as { code?: unknown })?.code, method: req.method, section: first }, "Falha nos arcos da campanha")
        throw new DomainError(502, "Arcos e tempo indisponíveis. Tente novamente.")
    }
})
