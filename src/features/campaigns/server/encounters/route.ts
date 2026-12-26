import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { ok } from "@/lib/api/responses"
import { DomainError, withRoute } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { draftSchema, encounterCommandSchema, outcomeSchema, revealSchema, startSchema, waveRunSchema } from "../../encounters/schema"
import { missing } from "../access"
import { loadMaster, requireWritable } from "../materials/access"
import { editEncounter, settleEncounter } from "./commands"
import { startDraft, stopDraft } from "./draft"
import { readEncounter } from "./queries"
import { applyWave, revealUnits, startEncounter } from "./start"

/**
 * `/api/campaigns/[id]/encounters/[sessionId]/[blockId]/[[...action]]` (DND-137). Só do mestre: `campaigns.play`, vínculo ativo e
 * propriedade da campanha em toda chamada. `If-Match` leva a revisão que a tela mostrava. `?play=` é a partida do Escudo: o encontro é lido
 * na versão do roteiro que ela usa.
 */
const reply = (data: unknown) => ok(data, { headers: { "Cache-Control": "private, no-store" } })
const uuid = z.uuid()

export const encounterRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const path = (params as { path?: string[] }).path ?? []
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Simulação de outro usuário nunca abre a preparação de alguém.
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    const master = await loadMaster(params.id, account.id)
    try {
        if (path.length < 2 || path.length > 3) throw missing()
        const sessionId = uuid.parse(path[0]), blockId = uuid.parse(path[1]), action = path[2]
        const asked = new URL(req.url).searchParams.get("play")
        const playId = asked === null ? null : uuid.parse(asked)
        if (req.method === "GET") {
            if (action) throw missing()
            return reply(await readEncounter(master, sessionId, blockId, playId))
        }
        if (req.method !== "POST" || !action) throw missing()
        requireWritable(master)
        const revision = z.coerce.number().int().min(0).parse(req.headers.get("If-Match") ?? undefined)
        const body = await req.json().catch(() => null)
        const at = [master, sessionId, blockId, revision] as const
        if (action === "edit") await editEncounter(...at, encounterCommandSchema.parse(body), playId)
        else if (action === "outcome") await settleEncounter(...at, outcomeSchema.parse(body), playId)
        else if (action === "draft") await startDraft(master, sessionId, blockId, draftSchema.parse(body).operation, playId)
        else if (action === "draft-stop") await stopDraft(master, blockId, draftSchema.parse(body).operation)
        else if (action === "start" || action === "wave" || action === "reveal") {
            const result = action === "start" ? await startEncounter(...at, startSchema.parse(body), playId) : action === "wave" ? await applyWave(...at, waveRunSchema.parse(body), playId) : await revealUnits(...at, revealSchema.parse(body), playId)
            return reply({ result, encounter: await readEncounter(master, sessionId, blockId, playId) })
        } else throw missing()
        return reply(await readEncounter(master, sessionId, blockId, playId))
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, error.issues[0]?.code === "custom" || /[.!]$/.test(error.issues[0]?.message ?? "") ? error.issues[0]!.message : "Confira os dados e tente novamente.")
        // Só o tipo do erro: a mensagem pode citar o roteiro ou a ficha.
        logger.warn({ reason: (error as Error)?.name, code: (error as { code?: unknown })?.code, method: req.method, section: path[2] }, "Falha no encontro")
        throw new DomainError(502, "Encontro indisponível. Tente novamente.")
    }
})
