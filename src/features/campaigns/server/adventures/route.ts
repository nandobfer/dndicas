import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { ok } from "@/lib/api/responses"
import { DomainError, withRoute } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { logger } from "@/lib/logger"
import { COPY_VERSIONS } from "../../adventures/constants"
import { copyRequestSchema, copyRetrySchema, expectedPartySchema } from "../../adventures/schema"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { missing } from "../access"
import { loadMaster } from "../materials/access"
import { cancelCopy, retryCopy, saveExpectedParty, startCopy } from "./commands"
import { readParty } from "./party"
import { checkFiles, listCopies, listSources, previewCopy, readContent, readCopy, readPending } from "./queries"
import { resumeCopies } from "./recovery"
import { applyTiming } from "../timing/apply"
import { measureTiming } from "../timing/outcome"
import { readTiming } from "../timing/queries"
import { summaryOf } from "../../timing/compare"
import { timingApplySchema } from "../../timing/schema"

/**
 * `/api/campaigns/adventures/[[...path]]` (DND-146). `campaigns.play` e propriedade da origem e do destino em toda chamada. `X-Operation`
 * identifica a cópia: repetir o pedido devolve a mesma. Em `timing` (DND-180), ele identifica a abertura da comparação ou a gravação.
 */
const reply = (data: unknown, status = 200) => ok(data, { status, headers: { "Cache-Control": "private, no-store" } })
const uuid = z.uuid()
const objectId = z.string().regex(/^[a-f0-9]{24}$/i).toLowerCase()
const partySchema = z.strictObject({ party: expectedPartySchema.nullable() })

export const adventureRoute = withRoute<{ path?: string[] }>(async ({ req, params }) => {
    const path = params.path ?? []
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Simulação de outro usuário nunca abre a preparação de alguém.
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    await dbConnect()
    const query = new URL(req.url).searchParams
    const body = () => req.json().catch(() => null)
    const [area, id, action] = path
    if (!area || path.length > 3) throw missing()
    try {
        if (req.method === "GET") {
            if (area === "copies" && id && action === "texts") return reply(await readPending(account.id, uuid.parse(id)))
            if (area === "timing" && id) {
                const campaignId = objectId.parse(id)
                const read = async () => readTiming(await loadMaster(campaignId, account.id))
                if (action === "summary") return reply(summaryOf(await read()))
                if (!action) return reply(await measureTiming(campaignId, uuid.safeParse(req.headers.get("X-Operation")).data ?? null, read))
            }
            if (action) throw missing()
            if (area === "sources") return reply(id ? await readContent(account.id, objectId.parse(id), z.enum(COPY_VERSIONS).parse(query.get("version") ?? "prepared")) : await listSources(account.id))
            if (area === "party" && id) return reply(await readParty(await loadMaster(objectId.parse(id), account.id), z.coerce.number().int().min(0).parse(query.get("skip") ?? 0)))
            if (area !== "copies") throw missing()
            await resumeCopies(account.id)
            return reply(id ? await readCopy(account.id, uuid.parse(id)) : await listCopies(account.id))
        }
        if (req.method === "PUT" && area === "party" && id && !action) {
            const master = await loadMaster(objectId.parse(id), account.id)
            await saveExpectedParty(master, partySchema.parse(await body()).party)
            return reply(await readParty(master))
        }
        if (req.method !== "POST") throw missing()
        if (area === "preview" && !id) return reply(await previewCopy(account.id, copyRequestSchema.parse(await body())))
        if (area === "files" && !id) return reply(await checkFiles(account.id, copyRequestSchema.parse(await body())))
        if (area === "timing" && id && action === "apply") return reply(await applyTiming(await loadMaster(objectId.parse(id), account.id), uuid.parse(req.headers.get("X-Operation")), timingApplySchema.parse(await body())))
        if (area !== "copies") throw missing()
        if (!id) return reply(await readCopy(account.id, (await startCopy(account.id, uuid.parse(req.headers.get("X-Operation")), copyRequestSchema.parse(await body())))._id), 202)
        const copyId = uuid.parse(id)
        if (action === "cancel") await cancelCopy(account.id, copyId)
        else if (action === "retry") await retryCopy(account.id, copyId, copyRetrySchema.parse((await body()) ?? {}))
        else throw missing()
        return reply(await readCopy(account.id, copyId))
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, /[.!]$/.test(error.issues[0]?.message ?? "") ? error.issues[0]!.message : "Confira os dados e tente novamente.")
        // Só o tipo do erro: a mensagem pode citar a preparação.
        logger.warn({ reason: (error as Error)?.name, code: (error as { code?: unknown })?.code, method: req.method, section: area }, "Falha na biblioteca de aventuras")
        throw new DomainError(502, "A biblioteca de aventuras está indisponível. Tente novamente.")
    }
})
