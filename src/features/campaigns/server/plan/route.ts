import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { logger } from "@/lib/logger"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { planCommandsSchema, planVersionSchema } from "../../plan/schema"
import { missing } from "../access"
import { ownerOnly } from "../journal/entries"
import { loadViewer } from "../journal/visibility"
import { editPlan, readPlan } from "./plan"
import { listVersions, readVersion, restoreVersion, saveVersion } from "./versions"

/**
 * `/api/campaigns/[id]/plan/[[...path]]` (DND-126). O plano é do mestre: `campaigns.play`, vínculo ativo e propriedade da
 * campanha em toda chamada (o `*` do Perfix não dá poder de mestre). `If-Match` leva a revisão que ele viu.
 */
const reply = (data: unknown, status = 200) => ok(data, { status, headers: { "Cache-Control": "private, no-store" } })
const revisionSchema = z.coerce.number().int().min(0)
const versionNumber = z.coerce.number().int().min(1)

export const planRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const path = (params as { path?: string[] }).path ?? []
    const [first, second, third] = path
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Simulação de outro usuário nunca abre o plano de alguém.
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    const viewer = await loadViewer(params.id, account.id)
    if (!viewer.owner) throw ownerOnly()
    if (path.length > 3) throw missing()

    try {
        if (req.method === "GET") {
            if (!first) return reply(await readPlan(viewer))
            if (first === "versions" && !second) return reply(await listVersions(viewer))
            if (first === "versions" && !third) return reply(await readVersion(viewer, versionNumber.parse(second)))
        }
        if (req.method === "POST") {
            const write = () => [viewer.campaignId, account.id, revisionSchema.parse(req.headers.get("If-Match") ?? undefined), z.uuid().parse(req.headers.get("X-Operation"))] as const
            const body = () => req.json().catch(() => null)
            if (first === "commands" && !second) return reply(await editPlan(...write(), planCommandsSchema.parse(await body()).commands))
            if (first === "versions" && !second) return reply(await saveVersion(...write(), planVersionSchema.parse(await body())), 201)
            if (first === "versions" && third === "restore") return reply(await restoreVersion(...write(), versionNumber.parse(second)))
        }
        throw missing()
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, "Confira os dados e tente novamente.")
        logger.warn({ err: error, method: req.method, section: first }, "Falha no plano da campanha")
        throw new DomainError(502, "Plano indisponível. Tente novamente.")
    }
})
