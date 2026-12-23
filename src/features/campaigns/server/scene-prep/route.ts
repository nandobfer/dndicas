import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { logger } from "@/lib/logger"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { placeRequest } from "../../scene-prep/description"
import { chooseSchema, correctSchema, estimateSchema, exposureSchema, inspectSchema, linkSchema, reviewSchema, sourceSchema, startSchema } from "../../scene-prep/schema"
import { objectId } from "../../scenes/schema"
import { missing } from "../access"
import { loadMaster, requireWritable } from "../materials/access"
import { cancelPlace, choosePlace, correctMap, inspectPlace, retryPlace, reviewPlace, setExposure, startPlaces } from "./commands"
import { generateDescription, readDescription, saveDescription, stopDescription } from "./describe"
import { linkPlace, scenesUsing } from "./link"
import { estimatePlaces, readPlaces, sourcePicture } from "./queries"

/**
 * `/api/campaigns/[id]/scene-prep/[[...path]]` (DND-136). A preparação dos lugares é do mestre: `campaigns.play`, vínculo ativo e
 * propriedade da campanha em toda chamada (o `*` do Perfix não dá acesso). `If-Match` leva a revisão da preparação que ele viu; sem
 * ele, `choose` e `inspect` começam a de uma cena que ainda não tem uma.
 */
const headers = { "Cache-Control": "private, no-store" }
const reply = (data: unknown, status = 200) => ok(data, { status, headers })
const uuid = z.uuid()

export const scenePrepRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const path = (params as { path?: string[] }).path ?? []
    const [first, second, third] = path
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Simulação de outro usuário nunca abre a preparação de alguém.
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    const master = await loadMaster(params.id, account.id)
    const query = new URL(req.url).searchParams
    const body = () => req.json().catch(() => null)
    const revision = () => z.coerce.number().int().min(1).parse(req.headers.get("If-Match") ?? undefined)

    try {
        if (path.length > 3) throw missing()
        if (req.method === "GET") {
            if (first === "source" && !second) {
                const { source, id, versionId, version, page } = Object.fromEntries(query)
                const picture = await sourcePicture(master.campaignId, sourceSchema.parse(source === "material" ? { source, id, version: Number(version), page: Number(page) } : source === "map" ? { source, id, versionId } : { source, id }))
                await loadMaster(params.id, account.id)
                return new Response(new Uint8Array(picture), { headers: { ...headers, "Content-Type": "image/jpeg", "X-Content-Type-Options": "nosniff" } })
            }
            if (first === "maps" && second && third === "scenes") return reply(await scenesUsing(master.campaignId, objectId.parse(second), objectId.parse(query.get("version"))))
            if (first && second === "description" && !third) return reply(await readDescription(master, uuid.parse(first)))
            if (first !== "sessions" || !second || third) throw missing()
            await import("./recovery").then(({ resumePlaces }) => resumePlaces(master.campaignId))
            return reply(await readPlaces(master, uuid.parse(second)))
        }
        requireWritable(master)
        if (req.method !== "POST" || !first) throw missing()
        if (!second) {
            if (first === "estimate") return reply(await estimatePlaces(estimateSchema.parse(await body()).scenes.length))
            if (first === "exposure") return reply(await setExposure(master, exposureSchema.parse(await body())))
            if (first !== "start") throw missing()
            const input = startSchema.parse(await body())
            await startPlaces(master, input)
            return reply(await readPlaces(master, input.sessionId), 202)
        }
        if (first === "maps" && third === "correct") return reply(await correctMap(master, objectId.parse(second), uuid.parse(req.headers.get("X-Operation")), correctSchema.parse(await body())))
        if (second === "description" && third) {
            const scene = uuid.parse(first)
            const seen = () => z.coerce.number().int().min(0).parse(req.headers.get("If-Match") ?? undefined)
            if (third === "save") await saveDescription(master, scene, seen(), placeRequest.parse(await body()))
            else if (third === "generate") await generateDescription(master, scene, seen(), uuid.parse(req.headers.get("X-Operation")))
            else if (third === "stop") await stopDescription(master, scene, uuid.parse(req.headers.get("X-Operation")))
            else throw missing()
            return reply(await readDescription(master, scene), third === "generate" ? 202 : 200)
        }
        if (third) throw missing()
        const id = uuid.parse(first)
        const seen = () => (req.headers.has("If-Match") ? revision() : null)
        if (second === "choose") await choosePlace(master, id, seen(), chooseSchema.parse(await body()))
        else if (second === "inspect") await inspectPlace(master, id, seen(), inspectSchema.parse(await body()))
        else if (second === "retry") await retryPlace(master, id, revision())
        else if (second === "cancel") await cancelPlace(master, id, revision())
        else if (second === "review") await reviewPlace(master, id, revision(), reviewSchema.parse(await body()))
        else if (second === "link") await linkPlace(master, id, revision(), linkSchema.parse(await body()))
        else throw missing()
        return reply(null, 202)
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, error.issues[0]?.code === "custom" || /[.!]$/.test(error.issues[0]?.message ?? "") ? error.issues[0]!.message : "Confira os dados e tente novamente.")
        // Só o tipo do erro: a mensagem pode citar o material ou o roteiro.
        logger.warn({ reason: (error as Error)?.name, code: (error as { code?: unknown })?.code, method: req.method, section: second ?? first }, "Falha na preparação de lugares")
        throw new DomainError(502, "Preparação de lugares indisponível. Tente novamente.")
    }
})
