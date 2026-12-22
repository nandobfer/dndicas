import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { logger } from "@/lib/logger"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { structureApproveSchema, structureCommandSchema, structureIdentifySchema, structureRedoSchema, structureStartSchema } from "../../structure/schema"
import { missing } from "../access"
import { loadMaster, requireWritable } from "../materials/access"
import { approveItems, finishReview } from "./approve"
import { cancelStructure, commandStructure, redoItem, retryStructure, startStructure } from "./commands"
import { readIdentification, startIdentification } from "./identify"
import { estimateStructure, readStructure } from "./queries"

/**
 * `/api/campaigns/[id]/structure/[[...path]]` (DND-128). A estruturação é do mestre: `campaigns.play`, vínculo ativo e
 * propriedade da campanha em toda chamada (o `*` do Perfix não dá acesso). `If-Match` leva a revisão que ele viu; 0, nenhuma.
 */
const reply = (data: unknown, status = 200) => ok(data, { status, headers: { "Cache-Control": "private, no-store" } })
const itemId = z.string().regex(/^(?:[a-f0-9]{24}|[0-9a-f-]{36})$/)

export const structureRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const path = (params as { path?: string[] }).path ?? []
    const [first, second, third] = path
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Simulação de outro usuário nunca abre a preparação de alguém.
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    const master = await loadMaster(params.id, account.id)
    if (path.length > 3) throw missing()
    const body = () => req.json().catch(() => null)
    const revision = () => z.coerce.number().int().min(0).parse(req.headers.get("If-Match") ?? undefined)

    try {
        if (req.method === "GET") {
            if (!first) {
                await import("./recovery").then(({ resumeStructure }) => resumeStructure(master.campaignId))
                return reply(await readStructure(master))
            }
            if (first === "identify" && second && !third) return reply(await readIdentification(master, z.uuid().parse(second)))
            throw missing()
        }
        requireWritable(master)
        if (req.method !== "POST") throw missing()
        if (first === "items" && second && third === "redo") {
            await redoItem(master, revision(), itemId.parse(second), structureRedoSchema.parse(await body()).guidance)
            return reply(await readStructure(master), 202)
        }
        if (second) throw missing()
        switch (first) {
            case "estimate":
                return reply(await estimateStructure(master, structureStartSchema.parse(await body())))
            case "identify":
                return reply(await startIdentification(master, structureIdentifySchema.parse(await body())), 201)
            case "start":
                await startStructure(master, revision(), structureStartSchema.parse(await body()))
                break
            case "retry":
                await retryStructure(master, revision())
                break
            case "cancel":
                await cancelStructure(master)
                break
            case "commands":
                await commandStructure(master, revision(), structureCommandSchema.parse(await body()))
                break
            case "approve": {
                const { ids, expected } = structureApproveSchema.parse(await body())
                await approveItems(master.campaignId, master.userId, revision(), ids, expected)
                break
            }
            case "finish":
                await finishReview(master.campaignId, master.userId, revision())
                break
            default:
                throw missing()
        }
        return reply(await readStructure(master))
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, error.issues[0]?.code === "custom" || /[.!]$/.test(error.issues[0]?.message ?? "") ? error.issues[0]!.message : "Confira os dados e tente novamente.")
        // Só o tipo do erro: a mensagem pode citar a ideia do mestre ou um material.
        logger.warn({ reason: (error as Error)?.name, code: (error as { code?: unknown })?.code, method: req.method, section: first }, "Falha na estruturação da campanha")
        throw new DomainError(502, "Estruturação indisponível. Tente novamente.")
    }
})
