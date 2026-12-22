import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { logger } from "@/lib/logger"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { worldFiltersSchema, worldLinkSchema, worldMatchSchema } from "../../world/schema"
import { missing } from "../access"
import { ownerOnly } from "../journal/entries"
import { loadViewer } from "../journal/visibility"
import { linkSheet } from "./links"
import { readOverview } from "./overview"
import { findMatches, getRecord, listRecords, listUnlinked } from "./records"

/**
 * `/api/campaigns/[id]/world/[[...path]]` (DND-124). Tudo aqui é do mestre: `campaigns.play`, vínculo ativo e propriedade
 * da campanha em toda chamada (o `*` do Perfix não dá poder de mestre). Editar, publicar e excluir ficam na rota do diário.
 */
const reply = (data: unknown, status = 200) => ok(data, { status, headers: { "Cache-Control": "private, no-store" } })

export const worldRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const [first, second, third] = (params as { path?: string[] }).path ?? []
    const method = req.method
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Simulação de outro usuário nunca abre a preparação de alguém.
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    const viewer = await loadViewer(params.id, account.id)
    if (!viewer.owner) throw ownerOnly()
    if (third) throw missing()
    const query = req.nextUrl.searchParams
    const param = (name: string) => query.get(name) || null

    try {
        if (method === "GET") {
            if (first === "overview" && !second) return reply(await readOverview(viewer))
            if (first === "records" && !second) return reply(await listRecords(viewer, worldFiltersSchema.parse({ kind: param("kind"), status: param("status"), publication: param("publication"), q: query.get("q") ?? "", cursor: param("cursor") ?? 0 })))
            if (first === "records" && second) return reply(await getRecord(viewer, second))
            if (first === "unlinked" && !second) return reply(await listUnlinked(viewer))
            if (first === "matches" && !second) return reply(await findMatches(viewer, worldMatchSchema.parse({ name: query.get("name") ?? "" }).name))
        }
        if (first === "links" && !second && method === "POST") {
            const operation = z.uuid().parse(req.headers.get("X-Operation"))
            const input = worldLinkSchema.parse(await req.json().catch(() => null))
            return reply(await linkSheet(viewer.campaignId, account.id, operation, input), 201)
        }
        throw missing()
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, "Confira os dados e tente novamente.")
        logger.warn({ err: error, method, section: first }, "Falha na preparação da campanha")
        throw new DomainError(502, "Preparação indisponível. Tente novamente.")
    }
})
