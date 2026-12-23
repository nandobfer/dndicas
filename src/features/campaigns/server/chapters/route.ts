import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { logger } from "@/lib/logger"
import { chapterApplySchema, chapterCommandSchema, chapterRedoSchema, chapterStartSchema } from "../../chapters/schema"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { missing } from "../access"
import { loadMaster, requireWritable } from "../materials/access"
import { applyChapter } from "./apply"
import { cancelChapter, commandChapter, redoPart, retryChapter, startChapters } from "./commands"
import { estimateChapters, readChapter, readChapters } from "./queries"

/**
 * `/api/campaigns/[id]/chapters/[[...path]]` (DND-129). A preparação é do mestre: `campaigns.play`, vínculo ativo e propriedade da
 * campanha em toda chamada (o `*` do Perfix não dá acesso). `If-Match` leva a revisão da preparação que ele viu; `start` leva a de
 * cada capítulo no corpo.
 */
const reply = (data: unknown, status = 200) => ok(data, { status, headers: { "Cache-Control": "private, no-store" } })
const partId = z.string().regex(/^(?:[a-f0-9]{24}|[0-9a-f-]{36})$/)

export const chaptersRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const path = (params as { path?: string[] }).path ?? []
    const [first, second, third, fourth] = path
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Simulação de outro usuário nunca abre a preparação de alguém.
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    const master = await loadMaster(params.id, account.id)
    const body = () => req.json().catch(() => null)
    const revision = () => z.coerce.number().int().min(1).parse(req.headers.get("If-Match") ?? undefined)

    try {
        if (req.method === "GET") {
            if (second) throw missing()
            await import("./recovery").then(({ resumeChapters }) => resumeChapters(master.campaignId))
            return reply(first ? await readChapter(master, z.uuid().parse(first)) : await readChapters(master))
        }
        requireWritable(master)
        if (req.method !== "POST" || !first) throw missing()
        if (!second) {
            if (first === "estimate") return reply(await estimateChapters(master, chapterStartSchema.parse(await body())))
            if (first !== "start") throw missing()
            await startChapters(master, chapterStartSchema.parse(await body()))
            return reply(await readChapters(master), 202)
        }
        const id = z.uuid().parse(first)
        if (second === "parts" && third && fourth === "redo" && path.length === 4) await redoPart(master, id, revision(), partId.parse(third), chapterRedoSchema.parse(await body()).guidance)
        else if (third) throw missing()
        else if (second === "retry") await retryChapter(master, id, revision())
        else if (second === "cancel") await cancelChapter(master, id)
        else if (second === "commands") await commandChapter(master, id, revision(), chapterCommandSchema.parse(await body()))
        else if (second === "apply") await applyChapter(master.campaignId, master.userId, id, revision(), chapterApplySchema.parse(await body()))
        else throw missing()
        return reply(await readChapter(master, id))
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, error.issues[0]?.code === "custom" || /[.!]$/.test(error.issues[0]?.message ?? "") ? error.issues[0]!.message : "Confira os dados e tente novamente.")
        // Só o tipo do erro: a mensagem pode citar a orientação do mestre ou um material.
        logger.warn({ reason: (error as Error)?.name, code: (error as { code?: unknown })?.code, method: req.method, section: second ?? first }, "Falha na preparação de capítulos")
        throw new DomainError(502, "Preparação de capítulos indisponível. Tente novamente.")
    }
})
