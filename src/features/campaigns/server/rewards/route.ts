import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { logger } from "@/lib/logger"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { deliverSchema, recipientsSchema, transferSchema, undoSchema } from "../../rewards/schema"
import { missing } from "../access"
import { loadMaster, requireWritable } from "../materials/access"
import { deliver, planRecipients, transfer, undo } from "./commands"
import { readRewards } from "./queries"

/**
 * `/api/campaigns/[id]/rewards/[[...path]]` (DND-138). As entregas são do mestre: `campaigns.play`, vínculo ativo e propriedade da
 * campanha em toda chamada (o `*` do Perfix não dá acesso). `?session=` diz de que sessão é a resposta.
 */
const reply = (data: unknown) => ok(data, { headers: { "Cache-Control": "private, no-store" } })
const uuid = z.uuid()

export const rewardsRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const path = (params as { path?: string[] }).path ?? []
    const [first, second, third] = path
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Simulação de outro usuário nunca entrega nada em nome de alguém.
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    const master = await loadMaster(params.id, account.id)
    const body = () => req.json().catch(() => null)

    try {
        const sessionId = uuid.parse(req.nextUrl.searchParams.get("session"))
        if (req.method === "GET") {
            if (first) throw missing()
            return reply(await readRewards(master, sessionId))
        }
        requireWritable(master)
        if (req.method !== "POST" || path.length > 3) throw missing()
        const blockId = uuid.parse(first)
        const revision = z.coerce.number().int().min(0).parse(req.headers.get("If-Match") ?? undefined)
        const operation = uuid.parse(req.headers.get("X-Operation"))
        if (second === "recipients" && !third) {
            const input = recipientsSchema.parse({ ...(await body()), sessionId })
            await planRecipients(master, blockId, revision, sessionId, input.characterIds)
        } else if (second === "deliver" && !third) await deliver(master, blockId, revision, operation, deliverSchema.parse({ ...(await body()), sessionId }))
        else if (second === "transfer" && !third) await transfer(master, blockId, revision, operation, transferSchema.parse(await body()))
        else if (second === "undo" && third) await undo(master, blockId, uuid.parse(third), revision, operation, undoSchema.parse((await body()) ?? {}).recordOnly)
        else throw missing()
        return reply(await readRewards(master, sessionId))
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, /[.!]$/.test(error.issues[0]?.message ?? "") ? error.issues[0]!.message : "Confira os dados e tente novamente.")
        // Só o tipo do erro: a mensagem pode citar o prêmio ou a ficha.
        logger.warn({ reason: (error as Error)?.name, code: (error as { code?: unknown })?.code, method: req.method, section: second }, "Falha nas recompensas")
        throw new DomainError(502, "As recompensas estão indisponíveis. Tente novamente.")
    }
})
