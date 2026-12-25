import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { ok } from "@/lib/api/responses"
import { DomainError, withRoute } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { anotherSchema, applySchema, decideSchema, proposeSchema, reuseSchema, undoSchema } from "../../reconcile/schema"
import { missing } from "../access"
import { loadMaster, requireWritable } from "../materials/access"
import { applyItems } from "./apply"
import type { Acted } from "./cycle"
import { readReconcile } from "./queries"
import { propose, proposeAnother } from "./queue"
import { reuse } from "./reuse"
import { decide } from "./review"
import { undoApplication } from "./undo"

/**
 * `/api/campaigns/[id]/reconcile/[[...path]]` (DND-134). Só do mestre: `campaigns.play`, vínculo ativo e propriedade da campanha em toda
 * chamada (o `*` do Perfix não dá acesso). `If-Match` leva a revisão da rodada nos pedidos à IA; nas outras ações, cada item leva o
 * resumo do que o mestre viu. `X-Operation` identifica o pedido: repetir não faz de novo.
 */
const reply = (data: unknown, status = 200) => ok(data, { status, headers: { "Cache-Control": "private, no-store" } })

export const reconcileRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const [section = "", id, extra] = (params as { path?: string[] }).path ?? []
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Simulação de outro usuário nunca abre a preparação de alguém.
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    const master = await loadMaster(params.id, account.id)
    const body = () => req.json().catch(() => null)
    const revision = () => z.coerce.number().int().min(0).parse(req.headers.get("If-Match") ?? undefined)
    const operation = () => z.uuid().parse(req.headers.get("X-Operation"))

    try {
        if (extra || (id && section !== "undo")) throw missing()
        if (req.method === "GET") {
            if (section) throw missing()
            await import("./recovery").then(({ resumeReconcile }) => resumeReconcile(master.campaignId))
            return reply(await readReconcile(master))
        }
        requireWritable(master)
        let acted: Acted | null = null
        const asks = section === "propose" || section === "another"
        if (section === "propose") await propose(master, revision(), operation(), proposeSchema.parse(await body()).places)
        else if (section === "another") await proposeAnother(master, revision(), operation(), anotherSchema.parse(await body()))
        else if (section === "decide") acted = await decide(master, operation(), decideSchema.parse(await body()))
        else if (section === "apply") acted = await applyItems(master, operation(), applySchema.parse(await body()))
        else if (section === "undo") await undoApplication(master, z.uuid().parse(id), operation(), undoSchema.parse(await body()))
        else if (section === "reuse") await reuse(master, operation(), reuseSchema.parse(await body()))
        else throw missing()
        return reply(await readReconcile(master, acted), asks ? 202 : 200)
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, "Confira os dados e tente novamente.")
        // Só o tipo do erro: a mensagem pode citar o plano ou uma proposta.
        logger.warn({ reason: (error as Error)?.name, code: (error as { code?: unknown })?.code, method: req.method, section }, "Falha nos ajustes da preparação")
        throw new DomainError(502, "Ajustes indisponíveis. Tente novamente.")
    }
})
