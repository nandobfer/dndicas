import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { logger } from "@/lib/logger"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { blockAddSchema, blockCommandSchema, houseRulesSchema, prepRestoreSchema, prepStartSchema, prepVersionSchema, recordsSchema, resourceSchema, rewriteSchema, sceneCommandSchema } from "../../session-prep/schema"
import { missing } from "../access"
import { loadMaster, requireWritable } from "../materials/access"
import { cancelPrep, retryPrep, startPreps, startRewrite } from "./commands"
import { addBlock, commandBlock, commandScene, linkResource } from "./edit"
import { estimatePreps, readPrep, readPreps, readPrepVersion, readVersions } from "./queries"
import { createRecords } from "./records"
import { restorePrepVersion, saveHouseRules, savePrepVersion } from "./versions"

/**
 * `/api/campaigns/[id]/session-prep/[[...path]]` (DND-130). O roteiro é do mestre: `campaigns.play`, vínculo ativo e propriedade da
 * campanha em toda chamada (o `*` do Perfix não dá acesso). `If-Match` leva a revisão do que muda: a do trecho, em `blocks`; a do
 * plano, em `scenes`; a da preparação, no resto. `start` leva a de cada sessão no corpo.
 */
const reply = (data: unknown, status = 200) => ok(data, { status, headers: { "Cache-Control": "private, no-store" } })
const uuid = z.uuid()

export const sessionPrepRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const path = (params as { path?: string[] }).path ?? []
    const [first, second, third, fourth] = path
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Simulação de outro usuário nunca abre a preparação de alguém.
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    const master = await loadMaster(params.id, account.id)
    const body = () => req.json().catch(() => null)
    const revision = () => z.coerce.number().int().min(1).parse(req.headers.get("If-Match") ?? undefined)
    const number = (value: string) => z.coerce.number().int().min(1).parse(value)

    try {
        if (path.length > 4) throw missing()
        if (req.method === "GET") {
            await import("./recovery").then(({ resumePreps }) => resumePreps(master.campaignId))
            if (!first) return reply(await readPreps(master))
            const id = uuid.parse(first)
            if (!second) return reply(await readPrep(master, id))
            if (second !== "versions" || fourth) throw missing()
            return reply(third ? await readPrepVersion(master, id, number(third)) : await readVersions(master, id))
        }
        requireWritable(master)
        if (req.method !== "POST" || !first) throw missing()
        if (!second) {
            if (first === "estimate") return reply(await estimatePreps(master, prepStartSchema.parse(await body())))
            if (first === "start") await startPreps(master, prepStartSchema.parse(await body()))
            else if (first === "house-rules") await saveHouseRules(master, houseRulesSchema.parse(await body()).houseRules)
            else throw missing()
            return reply(await readPreps(master), first === "start" ? 202 : 200)
        }
        const id = uuid.parse(first)
        const route = [second, third && "*", fourth].filter(Boolean).join("/")
        if (route === "retry") await retryPrep(master, id, revision())
        else if (route === "cancel") await cancelPrep(master, id, revision())
        else if (route === "rewrite") await startRewrite(master, id, revision(), rewriteSchema.parse(await body()))
        else if (route === "blocks") await addBlock(master, id, blockAddSchema.parse(await body()))
        else if (route === "blocks/*") await commandBlock(master, id, uuid.parse(third), revision(), blockCommandSchema.parse(await body()))
        else if (route === "scenes") await commandScene(master, id, revision(), sceneCommandSchema.parse(await body()))
        else if (route === "scenes/*/resource") await linkResource(master, id, revision(), uuid.parse(third), resourceSchema.parse(await body()))
        else if (route === "records") await createRecords(master, id, recordsSchema.parse(await body()))
        else if (route === "versions") await savePrepVersion(master, id, prepVersionSchema.parse(await body()).name)
        else if (route === "versions/*/restore") await restorePrepVersion(master, id, number(third!), prepRestoreSchema.parse(await body()).blockId)
        else throw missing()
        return reply(await readPrep(master, id))
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, error.issues[0]?.code === "custom" || /[.!]$/.test(error.issues[0]?.message ?? "") ? error.issues[0]!.message : "Confira os dados e tente novamente.")
        // Só o tipo do erro: a mensagem pode citar o roteiro ou a orientação do mestre.
        logger.warn({ reason: (error as Error)?.name, code: (error as { code?: unknown })?.code, method: req.method, section: second ?? first }, "Falha na preparação de sessões")
        throw new DomainError(502, "Preparação de sessões indisponível. Tente novamente.")
    }
})
