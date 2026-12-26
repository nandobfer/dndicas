import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { logger } from "@/lib/logger"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { improvisationEditSchema, improvisationFilterSchema, incorporateSchema } from "../../improvisation/schema"
import { missing } from "../access"
import { loadMaster, requireWritable } from "../materials/access"
import { discardImprovisation, editImprovisation, revalidateImprovisation } from "./drafts"
import { incorporateImprovisation } from "./incorporate"
import { previewImprovisation, readImprovisation, readImprovisations } from "./queries"

/**
 * `/api/campaigns/[id]/improvisations/[[...path]]` (DND-144). Só o mestre: `campaigns.play`, vínculo ativo e propriedade da campanha em
 * toda chamada. Criar um improviso é com o Agente Opex; aqui o mestre lê, corrige, descarta e incorpora. `If-Match` leva a revisão que ele viu.
 */
const reply = (data: unknown) => ok(data, { headers: { "Cache-Control": "private, no-store" } })
const uuid = z.uuid()

export const improvisationsRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const path = (params as { path?: string[] }).path ?? []
    const [first, second] = path
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Simulação de outro usuário nunca abre os improvisos de alguém.
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    const master = await loadMaster(params.id, account.id)

    try {
        if (path.length > 2) throw missing()
        if (!first) {
            if (req.method !== "GET") throw missing()
            return reply(await readImprovisations(master, improvisationFilterSchema.parse(Object.fromEntries(req.nextUrl.searchParams))))
        }
        const id = uuid.parse(first)
        if (req.method === "GET") {
            if (second && second !== "preview") throw missing()
            return reply(second ? await previewImprovisation(master, id) : await readImprovisation(master, id))
        }
        requireWritable(master)
        const revision = z.coerce.number().int().min(0).parse(req.headers.get("If-Match") ?? undefined)
        const body = () => req.json().catch(() => null)
        if (req.method === "PATCH" && !second) await editImprovisation(master, id, revision, improvisationEditSchema.parse(await body()))
        else if (req.method === "DELETE" && !second) await discardImprovisation(master, id, revision)
        else if (req.method === "POST" && second === "incorporate") await incorporateImprovisation(master, id, revision, incorporateSchema.parse(await body()))
        else if (req.method === "POST" && second === "revalidate") await revalidateImprovisation(master, id, revision)
        else throw missing()
        return reply(await readImprovisation(master, id))
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, /[.!]$/.test(error.issues[0]?.message ?? "") ? error.issues[0]!.message : "Confira os dados e tente novamente.")
        // Só o tipo do erro: a mensagem pode citar o texto do mestre.
        logger.warn({ reason: (error as Error)?.name, code: (error as { code?: unknown })?.code, method: req.method, section: second }, "Falha no improviso")
        throw new DomainError(502, "Os improvisos estão indisponíveis. Tente novamente.")
    }
})
