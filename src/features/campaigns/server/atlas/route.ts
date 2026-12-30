import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { logger } from "@/lib/logger"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { journeyChangesSchema, journeyInputSchema, markChangesSchema, markInputSchema, placeChangesSchema, placeInputSchema, placeLossSchema, placePersonSchema, placeSceneSchema } from "../../atlas/schema"
import { objectId } from "../../scenes/schema"
import { missing } from "../access"
import { requireOwnView, viewAs } from "../journal/view-as"
import { loadViewer } from "../journal/visibility"
import { loadMaster } from "../materials/access"
import { reviewInputSchema, startInputSchema } from "../../atlas/assembly-schema"
import { cancelAssembly, decideReview, startByMaster } from "./assembly/review"
import { estimateAssembly, readAssembly } from "./assembly/queries"
import { readCard } from "./card"
import { placeImage } from "./files"
import { createJourney, removeJourney, suggestStops, updateJourney } from "./journeys"
import { createMark, removeMark, updateMark } from "./marks"
import { addScene, createPlace, linkPerson, removePlace, updatePlace } from "./nodes"
import { readAtlas, readMap } from "./view"

/**
 * `/api/campaigns/[id]/atlas/[[...path]]` (DND-140). Ler: `campaigns.play` e vínculo ativo, com a projeção de cada leitor. Escrever:
 * só o dono da campanha (o `*` do Perfix não dá poder de mestre), com a campanha ativa, `X-Operation` e, na edição, `If-Match`.
 * `?as=<membro>` é o "Ver como jogador", só na leitura e só do dono.
 */
const reply = (data: unknown, status = 200) => ok(data, { status, headers: { "Cache-Control": "private, no-store" } })

async function atlasAccount() {
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Simulação de outro usuário nunca abre o atlas de alguém.
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    return account
}

export const atlasRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const path = (params as { path?: string[] }).path ?? []
    const [section, target, action] = path
    const { method } = req
    const account = await atlasAccount()
    const query = req.nextUrl.searchParams
    try {
        requireOwnView(method, query.get("as"))
        // `assembly` (DND-155) é só do dono, também na leitura: o jogador não sabe que ela existe.
        if (section === "assembly") {
            const master = await loadMaster(params.id, account.id)
            if (path.length > 2) throw missing()
            if (method === "GET" && !target) return reply(await readAssembly(master))
            if (method === "GET" && target === "estimate") return reply(await estimateAssembly(master))
            const operation = z.uuid().parse(req.headers.get("X-Operation"))
            if (method === "POST" && !target) return reply(await startByMaster(master, startInputSchema.parse(await req.json().catch(() => null)).estimate, z.coerce.number().int().min(0).optional().parse(req.headers.get("If-Match") ?? undefined)))
            if (method === "DELETE" && !target) return reply(await cancelAssembly(master))
            if (method === "POST" && target === "review") return reply(await decideReview(master, operation, reviewInputSchema.parse(await req.json().catch(() => null))))
            throw missing()
        }
        if (path.length > 3 || (target && !objectId.safeParse(target).success)) throw missing()
        if (method === "GET") {
            const reader = async (userId: string) => viewAs(await loadViewer(params.id, userId), query.get("as"))
            if (section === "suggestions" && !target) {
                const journey = query.get("journey")
                return reply(await suggestStops((await loadMaster(params.id, account.id)).campaignId, journey ? objectId.parse(journey) : null))
            }
            const viewer = await reader(account.id)
            if (!section) return reply(await readAtlas(viewer))
            if (section === "nodes" && target && !action) return reply(await readMap(viewer, target))
            if (section === "nodes" && target && action === "image") return await placeImage(viewer, target, query.get("v"), query.get("thumbnail") === "1", async () => reader((await atlasAccount()).id))
            if (section === "places" && target && !action) return reply(await readCard(viewer, target))
            throw missing()
        }

        const master = await loadMaster(params.id, account.id)
        const operation = z.uuid().parse(req.headers.get("X-Operation"))
        const revision = () => z.coerce.number().int().min(1).parse(req.headers.get("If-Match") ?? undefined)
        const body = async () => (await req.json().catch(() => null)) ?? {}
        if (section === "nodes") {
            if (method === "POST" && !target) return reply(await createPlace(master, operation, placeInputSchema.parse(await body())), 201)
            if (method === "PATCH" && target && !action) return reply(await updatePlace(master, target, revision(), operation, placeChangesSchema.parse(await body())))
            if (method === "DELETE" && target && !action) return reply(await removePlace(master, target, revision(), placeLossSchema.parse(await body())))
            if (method === "POST" && target && action === "scenes") return reply(await addScene(master, target, revision(), operation, placeSceneSchema.parse(await body())), 201)
            if (method === "POST" && target && action === "marks") return reply(await createMark(master, target, operation, markInputSchema.parse(await body())), 201)
        }
        if (section === "places" && method === "POST" && target && action === "people") return reply(await linkPerson(master, target, placePersonSchema.parse(await body())))
        if (section === "marks" && target && !action) {
            if (method === "PATCH") return reply(await updateMark(master, target, revision(), operation, markChangesSchema.parse(await body())))
            if (method === "DELETE") return reply(await removeMark(master, target, revision()))
        }
        if (section === "journeys" && !action) {
            if (method === "POST" && !target) return reply(await createJourney(master, operation, journeyInputSchema.parse(await body())), 201)
            if (method === "PATCH" && target) return reply(await updateJourney(master, target, revision(), operation, journeyChangesSchema.parse(await body())))
            if (method === "DELETE" && target) return reply(await removeJourney(master, target, revision()))
        }
        throw missing()
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, error.issues.find((issue) => issue.code === "custom")?.message ?? "Confira os dados e tente novamente.")
        logger.warn({ err: error, method, section }, "Falha no atlas da campanha")
        throw new DomainError(502, "Atlas indisponível. Tente novamente.")
    }
})
