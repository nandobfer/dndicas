import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { logger } from "@/lib/logger"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { relationIdSchema } from "../../journal/schema"
import { linkChangesSchema, linkInputSchema, linkTurnSchema } from "../../network/schema"
import { objectId } from "../../scenes/schema"
import { missing } from "../access"
import { requireOwnView, viewAs } from "../journal/view-as"
import { loadViewer } from "../journal/visibility"
import { loadMaster } from "../materials/access"
import { readNetwork } from "./view"
import { createLink, removeLink, turnLink, updateLink } from "./write"

/**
 * `/api/campaigns/[id]/network/[[...path]]` (DND-139). Ler: `campaigns.play` e vínculo ativo, com a projeção de cada leitor; `?at=<sessão>` é
 * como estava ao fim dela e `?as=<membro>`, o "Ver como jogador" do dono. Escrever: só o dono (o `*` do Perfix não dá poder de mestre),
 * com a campanha ativa e `If-Match` com a revisão da entrada de origem.
 */
const reply = (data: unknown, status = 200) => ok(data, { status, headers: { "Cache-Control": "private, no-store" } })

export const networkRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const path = (params as { path?: string[] }).path ?? []
    const [section, from, key, action] = path
    const { method } = req
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Simulação de outro usuário nunca abre a rede de alguém.
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    const query = req.nextUrl.searchParams
    try {
        const as = query.get("as")
        requireOwnView(method, as)
        if (method === "GET") {
            if (section) throw missing()
            const at = query.get("at")
            return reply(await readNetwork(await viewAs(await loadViewer(params.id, account.id), as), at, { as }))
        }
        const master = await loadMaster(params.id, account.id)
        if (section !== "links" || path.length > 4 || (action && action !== "change")) throw missing()
        const revision = z.coerce.number().int().min(1).parse(req.headers.get("If-Match") ?? undefined)
        const body = async () => (await req.json().catch(() => null)) ?? {}
        if (!from) {
            if (method === "POST") return reply(await createLink(master, revision, linkInputSchema.parse(await body())), 201)
            throw missing()
        }
        const link = relationIdSchema.safeParse(key)
        if (!objectId.safeParse(from).success || !link.success) throw missing()
        if (method === "POST" && action) return reply(await turnLink(master, from, link.data, revision, linkTurnSchema.parse(await body())), 201)
        if (method === "PATCH" && !action) return reply(await updateLink(master, from, link.data, revision, linkChangesSchema.parse(await body())))
        if (method === "DELETE" && !action) return reply(await removeLink(master, from, link.data, revision))
        throw missing()
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, error.issues.find((issue) => issue.code === "custom" || issue.code === "too_big")?.message ?? "Confira os dados e tente novamente.")
        logger.warn({ err: error, method }, "Falha na rede de relacionamentos da campanha")
        throw new DomainError(502, "Rede indisponível. Tente novamente.")
    }
})
