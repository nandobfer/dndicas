import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { ok } from "@/lib/api/responses"
import { DomainError, withRoute } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { CONFIRM_EXPOSURE_HEADER } from "../../presentation/constants"
import { presentationDraftSchema, suggestRequestSchema } from "../../presentation/schema"
import { missing } from "../access"
import { loadViewer } from "../journal/visibility"
import { ownerOnly } from "../journal/entries"
import { publishPresentation, savePresentation, withdrawPresentation } from "./commands"
import { readPresentation, readPublished } from "./queries"
import { stopSuggestion, suggestPresentation } from "./suggest"

/** `/api/campaigns/[id]/presentation[/publish|/suggest]` (DND-171). O jogador só lê a cópia publicada; o resto é do mestre. */
const reply = (data: unknown, status = 200) => ok(data, { status, headers: { "Cache-Control": "private, no-store" } })
const revisionSchema = z.coerce.number("Recarregue a página e tente de novo.").int().min(0)

export const presentationRoute = withRoute<{ id: string; path?: string[] }>(async ({ req, params }) => {
    const [action, ...rest] = params.path ?? []
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    if (rest.length || (action && action !== "publish" && action !== "suggest")) throw missing()
    const viewer = await loadViewer(params.id, account.id)
    // Simulação de outro usuário nunca abre a preparação de alguém.
    const master = viewer.owner && (!account.realUserId || account.realUserId === account.id)
    try {
        if (req.method === "GET") {
            if (action) throw missing()
            return reply(master ? await readPresentation(viewer) : { published: await readPublished(viewer.campaignId) })
        }
        if (!master) throw ownerOnly()
        const body = () => req.json().catch(() => null)
        const revision = () => revisionSchema.parse(req.headers.get("If-Match") ?? undefined)
        if (!action) {
            if (req.method !== "PUT") throw missing()
            const saved = await savePresentation(viewer, revision(), presentationDraftSchema.parse(await body()))
            return reply({ ...(await readPresentation(viewer)), saved })
        } else if (action === "publish") {
            if (req.method === "POST") await publishPresentation(viewer, revision(), req.headers.get(CONFIRM_EXPOSURE_HEADER))
            else if (req.method === "DELETE") await withdrawPresentation(viewer)
            else throw missing()
        } else {
            const operation = z.uuid("Recarregue a página e tente de novo.").parse(req.headers.get("X-Operation"))
            if (req.method === "POST") await suggestPresentation(viewer, operation, suggestRequestSchema.parse((await body()) ?? {}).fresh)
            else if (req.method === "DELETE") await stopSuggestion(viewer, operation)
            else throw missing()
        }
        return reply(await readPresentation(viewer), action === "suggest" && req.method === "POST" ? 202 : 200)
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, /[.!]$/.test(error.issues[0]?.message ?? "") ? error.issues[0]!.message : "Confira os dados e tente novamente.")
        // Só o tipo do erro: a mensagem pode citar o rascunho.
        logger.warn({ reason: (error as Error)?.name, code: (error as { code?: unknown })?.code, method: req.method, section: action ?? "rascunho" }, "Falha na apresentação da aventura")
        throw new DomainError(502, "A apresentação da aventura está indisponível. Tente novamente.")
    }
})
