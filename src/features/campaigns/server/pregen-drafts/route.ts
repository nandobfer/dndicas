import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { ok } from "@/lib/api/responses"
import { DomainError, withRoute } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { pregenApproveSchema, pregenEstimateSchema, pregenRedoSchema, pregenRequestSchema } from "../../pregens/schema"
import { missing } from "../access"
import { requirePlayable } from "../adventures/playable"
import { loadMaster } from "../materials/access"
import { approveDrafts } from "./approve"
import { discardDraft, dismissBatch, generatePregens, redoPart, resumeDraft, retryBatch, stopBatch, stopDraft } from "./commands"
import { estimatePregens, readPregenDrafts } from "./queries"

/**
 * `/api/campaigns/[id]/pregen-drafts/[[...path]]` (DND-170). Só o mestre: `campaigns.play`, vínculo ativo e propriedade da campanha em
 * toda chamada. `If-Match` leva a revisão do personagem ou do pedido; `approve` leva a de cada um no corpo.
 */
const reply = (data: unknown, status = 200) => ok(data, { status, headers: { "Cache-Control": "private, no-store" } })
const uuid = z.uuid()

export const pregenDraftsRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const path = (params as { path?: string[] }).path ?? []
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Simulação de outro usuário nunca abre a preparação de alguém.
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    const master = await loadMaster(params.id, account.id)
    const body = () => req.json().catch(() => null)
    const revision = () => z.coerce.number().int().min(1).parse(req.headers.get("If-Match") ?? undefined)
    try {
        const [first, second, third] = path
        if (path.length > 3) throw missing()
        if (req.method === "GET") {
            if (first) throw missing()
            await import("./recovery").then(({ resumePregenDrafts }) => resumePregenDrafts(master.campaignId))
            return reply(await readPregenDrafts(master))
        }
        if (req.method !== "POST" || !first) throw missing()
        requirePlayable(master)
        if (!second) {
            if (first === "estimate") return reply(await estimatePregens(master, pregenEstimateSchema.parse(await body())))
            if (first === "approve") return reply(await approveDrafts(master, pregenApproveSchema.parse(await body())))
            if (first !== "generate") throw missing()
            await generatePregens(master, pregenRequestSchema.parse(await body()))
            return reply(await readPregenDrafts(master), 202)
        }
        if (first === "batches") {
            const id = uuid.parse(second)
            if (third === "stop") await stopBatch(master, id)
            else if (third === "retry") await retryBatch(master, id, revision())
            else if (third === "dismiss") await dismissBatch(master, id)
            else throw missing()
        } else {
            if (third) throw missing()
            const id = uuid.parse(first)
            if (second === "redo") await redoPart(master, id, revision(), pregenRedoSchema.parse(await body()))
            else if (second === "resume") await resumeDraft(master, id, revision())
            else if (second === "stop") await stopDraft(master, id)
            else if (second === "discard") await discardDraft(master, id, revision())
            else throw missing()
        }
        return reply(await readPregenDrafts(master))
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, error.issues[0]?.code === "custom" || /[.!]$/.test(error.issues[0]?.message ?? "") ? error.issues[0]!.message : "Confira os dados e tente novamente.")
        // Só o tipo do erro: a mensagem pode citar a ficha ou a aventura.
        logger.warn({ reason: (error as Error)?.name, code: (error as { code?: unknown })?.code, method: req.method, section: path[1] ?? path[0] }, "Falha na criação de personagens preparados")
        throw new DomainError(502, "Personagens preparados indisponíveis. Tente novamente.")
    }
})
