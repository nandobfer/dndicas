import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { ok } from "@/lib/api/responses"
import { DomainError, withRoute } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { conclusionEditSchema, conclusionPublishSchema, conclusionWriteSchema, storyChoiceSchema } from "../../conclusion/schema"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { missing } from "../access"
import { loadMaster, requireWritable } from "../materials/access"
import { measureCampaign } from "../telemetry"
import { chooseStory, discardItem, editItem, restoreItem, writeItem } from "./commands"
import { publishItems } from "./publish"
import { readConclusion, readStory } from "./queries"
import { proposeConclusion, stopConclusion } from "./queue"

/**
 * `/api/campaigns/[id]/story/[[...path]]` (DND-173). Só do mestre: `campaigns.play`, vínculo ativo e propriedade da campanha em toda chamada
 * (o `*` do Perfix não dá acesso). `If-Match` leva a revisão da escolha ou do texto; `X-Operation` identifica o pedido.
 *
 * - `GET /` a decisão · `POST choice` continuar, concluir ou virar campanha
 * - `GET conclusion` a página do final · `POST propose`, `stop`, `publish`
 * - `POST items` · `PUT items/:id` · `POST items/:id/discard`, `items/:id/restore`
 *
 * O jogador lê o que foi publicado pelo Diário (`journal/recollection`).
 */
const reply = (data: unknown, status = 200) => ok(data, { status, headers: { "Cache-Control": "private, no-store" } })

export const storyRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const path = (params as { path?: string[] }).path ?? []
    const [first, id, action] = path
    const route = `${req.method} ${path.join("/")}`.trim()
    const identify = async () => {
        const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
        // Simulação de outro usuário nunca abre a preparação de alguém.
        if (account.realUserId && account.realUserId !== account.id) throw missing()
        return account.id
    }
    let userId: string | undefined
    const master = async () => loadMaster(params.id, (userId ??= await identify()))
    const writable = async () => {
        const loaded = await master()
        requireWritable(loaded)
        return loaded
    }
    const body = () => req.json().catch(() => null)
    const revision = () => z.coerce.number().int().min(0).parse(req.headers.get("If-Match") ?? undefined)
    const operation = () => z.uuid().parse(req.headers.get("X-Operation"))

    try {
        if (route === "GET") return reply(await readStory(await master()))
        if (route === "GET conclusion") {
            const loaded = await master()
            await import("./recovery").then(({ resumeConclusion }) => resumeConclusion(loaded.campaignId))
            return reply(await readConclusion(loaded))
        }
        // O acesso inteiro, da permissão à posse, é conferido dentro da medida: a recusa também conta.
        if (route === "POST choice") {
            await measureCampaign("story.close", async () => {
                const loaded = await writable()
                return chooseStory(loaded, storyChoiceSchema.parse(await body()).choice, revision(), operation())
            }, { skip: (done) => done.repeated })
            return reply(await readStory(await master()))
        }
        if (route === "POST publish") await measureCampaign("story.publish", async () => publishItems(await writable(), conclusionPublishSchema.parse(await body()), operation()), { skip: (done) => done.repeated })
        else {
            const loaded = await writable()
            const item = () => z.uuid().parse(id)
            if (route === "POST propose") await proposeConclusion(loaded, operation())
            else if (route === "POST stop") await stopConclusion(loaded)
            else if (route === "POST items") await writeItem(loaded, conclusionWriteSchema.parse(await body()), operation())
            else if (first === "items" && path.length === 2 && req.method === "PUT") await editItem(loaded, item(), revision(), conclusionEditSchema.parse(await body()))
            else if (first === "items" && path.length === 3 && req.method === "POST" && action === "discard") await discardItem(loaded, item(), revision())
            else if (first === "items" && path.length === 3 && req.method === "POST" && action === "restore") await restoreItem(loaded, item(), revision())
            else throw missing()
        }
        return reply(await readConclusion(await master()), route === "POST propose" ? 202 : route === "POST items" ? 201 : 200)
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, /[.!]$/.test(error.issues[0]?.message ?? "") ? error.issues[0]!.message : "Confira os dados e tente novamente.")
        // Só o tipo do erro: a mensagem pode citar o texto do final.
        logger.warn({ reason: (error as Error)?.name, code: (error as { code?: unknown })?.code, method: req.method, section: first }, "Falha no final da história")
        throw new DomainError(502, "Final da história indisponível. Tente novamente.")
    }
})
