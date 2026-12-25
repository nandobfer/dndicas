import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { logger } from "@/lib/logger"
import { applySchema, dismissSchema } from "../../barriers/review"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { missing } from "../access"
import { loadMaster, requireWritable } from "../materials/access"
import { applyWallReview, dismissWallReview, readWallReview, startWallReview, stopWallReview } from "./service"

/**
 * `/api/campaigns/[id]/scenes/[sceneId]/wall-review/[[...path]]` (DND-162). A revisão é do mestre: `campaigns.play`, vínculo ativo e
 * propriedade da campanha em toda chamada. Toda resposta traz o estado atual da revisão.
 */
const headers = { "Cache-Control": "private, no-store" }

export const wallReviewRoute = withRoute<{ id: string; sceneId: string }>(async ({ req, params }) => {
    const [action, ...more] = (params as { path?: string[] }).path ?? []
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Simulação de outro usuário nunca abre a preparação de alguém.
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    const master = await loadMaster(params.id, account.id)
    const { sceneId } = params
    const body = () => req.json().catch(() => null)
    const operation = () => z.uuid().parse(req.headers.get("X-Operation"))
    if (more.length) throw missing()
    let sceneRevision: number | null = null
    try {
        if (req.method === "GET") {
            if (action) throw missing()
        } else {
            requireWritable(master)
            if (action === "start") await startWallReview(master, sceneId, operation())
            else if (action === "stop") await stopWallReview(master, sceneId, operation())
            else if (action === "dismiss") await dismissWallReview(master, sceneId, dismissSchema.parse(await body()).review)
            else if (action === "apply") sceneRevision = await applyWallReview(master, sceneId, operation(), z.coerce.number().int().parse(req.headers.get("X-Access-Version") ?? undefined), applySchema.parse(await body()), account.realUserId)
            else throw missing()
        }
        return ok({ ...(await readWallReview(master, sceneId)), ...(sceneRevision === null ? {} : { sceneRevision }) }, { status: action === "start" ? 202 : 200, headers })
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, "Confira os dados e tente novamente.")
        logger.warn({ reason: (error as Error)?.name, code: (error as { code?: unknown })?.code, method: req.method, section: action }, "Falha na revisão de paredes")
        throw new DomainError(502, "Revisão de paredes indisponível. Tente novamente.")
    }
})
