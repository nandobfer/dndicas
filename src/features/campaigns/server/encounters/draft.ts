import { randomUUID } from "node:crypto"
import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import { DomainError } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { countedHeroes } from "../../adventures/party"
import { keptByMaster, withSuggestions } from "../../encounters/alternatives"
import { DRAFT_FAILURES, type DraftFailure } from "../../encounters/constants"
import { assess } from "../../encounters/difficulty"
import type { EncounterDto } from "../../encounters/dto"
import { estimateDuration } from "../../encounters/duration"
import { CampaignModel } from "../../models"
import { encounterRuns } from "../../models/encounter-runs"
import { encounters } from "../../models/encounters"
import { groupOf, planningOf } from "../defaults"
import { ownerTransaction } from "../journal/entries"
import { mayRead, type Master } from "../materials/access"
import { countRequest, runEnded, runsCancelled } from "../preparation-telemetry"
import { payStage } from "../structure/ai"
import { LostLease, StageError } from "../structure/job"
import { loadEncounter, readEncounterScript } from "./load"
import { draftOutput, draftRequest, suggestionsOf } from "./prompts"
import { auditEncounter, notifyEncounters } from "./realtime"

/**
 * Saídas de um encontro com IA (DND-177): uma chamada por pedido do mestre, sem fila e sem retomada. Só acrescenta sugestões, e não avança
 * a revisão do encontro: a resposta que chega durante a luta não recusa o reforço nem o desfecho que o mestre está pedindo.
 */
const ORIGIN = "campaign-encounters"
const LEASE = 60_000
const BEAT = 15_000
/** Pedidos lembrados por encontro. */
const KEPT = 20

type Live = { controller: AbortController; done: Promise<void> }
const store = globalThis as typeof globalThis & { __campaignEncounterDrafts?: Map<string, Live> }
const live = (store.__campaignEncounterDrafts ??= new Map())
/** Espera as gerações deste processo terminarem. */
export const settleDrafts = () => Promise.all([...live.values()].map((row) => row.done))

const running = () => new DomainError(409, "A IA já está preparando as saídas. Espere terminar ou pare antes de pedir de novo.", "DRAFT_RUNNING")

export async function readDraft(campaignId: string, blockId: string): Promise<EncounterDto["draft"]> {
    await expireDrafts(blockId)
    const doc = await encounterRuns().findOne({ _id: blockId, campaignId })
    return { generating: !!doc?.job, operation: doc?.job?.operation ?? null, failure: doc?.failure ? DRAFT_FAILURES[doc.failure] : null }
}

interface Request {
    master: Master
    sessionId: string
    blockId: string
    operation: string
    playId: string | null
}
async function inputOf({ master, sessionId, blockId, playId }: Request) {
    const script = await readEncounterScript(master, sessionId, blockId, playId)
    const [{ doc, units, heroes }, group, campaign] = await Promise.all([loadEncounter(master, sessionId, blockId, script), groupOf(master.campaignId), CampaignModel.findById(master.campaignId).select("defaults").lean()])
    const counted = countedHeroes(heroes, group.expected ?? group.planned)
    const { waves, terrain, alternatives = [] } = doc
    const kept = keptByMaster(alternatives)
    return {
        script,
        input: {
            content: script.content,
            place: script.place?.title ?? null,
            units,
            waves,
            terrain,
            levels: counted.filter((hero) => !hero.out).map((hero) => hero.level),
            rating: assess(units, counted, waves, terrain).stages[0]!.adjusted,
            duration: estimateDuration({ units, heroes: counted, waves, terrain, experience: planningOf(campaign).defaults.experience }),
            kept,
            previous: alternatives.filter((row) => !kept.includes(row)),
        },
    }
}

export async function startDraft(master: Master, sessionId: string, blockId: string, operation: string, playId: string | null = null) {
    const { campaignId, userId } = master
    const request: Request = { master, sessionId, blockId, operation, playId }
    // O encontro ainda está no roteiro? Conferido antes de gravar qualquer coisa.
    await readEncounterScript(master, sessionId, blockId, playId)
    await expireDrafts(blockId)
    const known = await encounterRuns().findOne({ _id: blockId, campaignId })
    if (known?.operations.includes(operation)) return
    if (known?.job) throw running()
    const { settings } = await loadCampaignStructurer()
    if (!(await structurerAvailability(settings)).available) throw new DomainError(409, DRAFT_FAILURES.unavailable, "AI_UNAVAILABLE")
    // Nenhuma outra em curso, numa escrita só: dois cliques nunca pagam duas chamadas.
    const claimed = await encounterRuns()
        .updateOne(
            { _id: blockId, campaignId, job: null, operations: { $ne: operation } },
            { $set: { job: { operation, until: Date.now() + LEASE }, failure: null, createdBy: userId, updatedAt: Date.now() }, $push: { operations: { $each: [operation], $slice: -KEPT } } },
            { upsert: true },
        )
        .catch((error: { code?: number }) => {
            if (error.code === 11000) return null
            throw error
        })
    if (!claimed) {
        if (await encounterRuns().findOne({ _id: blockId, campaignId, operations: operation })) return
        throw running()
    }
    countRequest("encounter.run", 1)
    const controller = new AbortController()
    const done = run(request, settings, controller).finally(() => live.delete(operation))
    live.set(operation, { controller, done })
    await auditEncounter(userId, blockId, { action: "saidas-gerar" })
    await notifyEncounters(campaignId, userId)
}

const failureOf = (error: unknown): DraftFailure => {
    if (error instanceof DomainError) return "access"
    if (!(error instanceof StageError)) return "failed"
    return error.code === "length" ? "invalid" : error.code in DRAFT_FAILURES ? (error.code as DraftFailure) : "failed"
}

async function run(request: Request, settings: CampaignStructurerSettings, controller: AbortController) {
    const { master, sessionId, blockId, operation } = request
    const { campaignId, userId } = master
    const own = { _id: blockId, campaignId, "job.operation": operation }
    const measure = { metered: { round: operation, at: Date.now() } }
    const keep = async () => {
        const kept = await encounterRuns().updateOne(own, { $set: { "job.until": Date.now() + LEASE } })
        if (!kept.matchedCount) controller.abort()
        return kept.matchedCount > 0
    }
    const beat = setInterval(() => void keep().catch(() => undefined), BEAT)
    try {
        const { script, input } = await inputOf(request)
        const output = await payStage(
            {
                campaignId,
                ownerId: userId,
                settings,
                signal: controller.signal,
                origin: ORIGIN,
                keyOf: (_stage, hash) => `encounter:${blockId}:${operation}:${hash}`,
                owns: keep,
                sending: async () => {
                    if (!(await encounterRuns().updateOne(own, { $set: { "job.sent": true, "job.until": Date.now() + LEASE } })).matchedCount) throw new LostLease()
                },
                settled: async () => undefined,
            },
            "encounter-exits",
            draftOutput,
            draftRequest(settings.structurer.instructions, input),
        )
        if (!(await mayRead(campaignId, userId))) throw new StageError("access", true)
        await ownerTransaction(campaignId, userId, async (_viewer, session) => {
            const ended = await encounterRuns().updateOne(own, { $set: { job: null, failure: null, updatedAt: Date.now() } }, { session })
            if (!ended.matchedCount) throw new LostLease()
            // As reservas e as saídas de agora: o mestre pode ter mexido nelas enquanto a IA respondia.
            const { doc } = await loadEncounter(master, sessionId, blockId, script, session)
            const { _id, alternatives = [], ...rest } = doc
            const fresh = suggestionsOf(output, input.waves, randomUUID).map((row) => (doc.waves.some((wave) => wave.id === row.waveId) ? row : { ...row, waveId: null }))
            await encounters().updateOne({ _id, campaignId }, { $set: { alternatives: withSuggestions(alternatives, fresh) }, $setOnInsert: withoutCampaign(rest) }, { upsert: true, session })
        })
        runEnded("encounter.run", measure, "ok")
    } catch (error) {
        // Parada pelo mestre ou já vencida: quem a encerrou gravou e contou o desfecho.
        if (!(error instanceof LostLease) && !controller.signal.aborted) {
            const code = failureOf(error)
            logger.warn({ module: ORIGIN, campaignId, blockId, code, ...(code === "failed" ? { reason: (error as Error)?.name } : {}) }, "Saídas do encontro não preparadas.")
            // Se nem isto gravar, a posse vence e a falha aparece na próxima leitura.
            const saved = await encounterRuns().updateOne(own, { $set: { job: null, failure: code, updatedAt: Date.now() } }).catch(() => undefined)
            if (saved?.matchedCount) runEnded("encounter.run", measure, "error", code)
        }
    } finally {
        clearInterval(beat)
    }
    await notifyEncounters(campaignId, userId)
}
/** O filtro já grava a campanha: repeti-la na criação seria um conflito. */
function withoutCampaign<T extends { campaignId: string }>({ campaignId: _campaignId, ...rest }: T) {
    return rest
}

/** Para só a geração que o mestre viu. Se ela já terminou, não há o que parar; a de outra janela segue. */
export async function stopDraft({ campaignId, userId }: Master, blockId: string, operation: string) {
    const stopped = await encounterRuns().updateOne({ _id: blockId, campaignId, "job.operation": operation }, { $set: { job: null, failure: null, updatedAt: Date.now() } })
    if (!stopped.matchedCount) return
    runsCancelled("encounter.run")
    live.get(operation)?.controller.abort()
    await auditEncounter(userId, blockId, { action: "saidas-parar" })
    await notifyEncounters(campaignId, userId)
}

/** Geração cuja posse venceu: o processo caiu. Vira falha, e só o mestre pede outra. */
export async function expireDrafts(blockId?: string): Promise<number> {
    const { modifiedCount } = await encounterRuns().updateMany({ ...(blockId ? { _id: blockId } : {}), "job.until": { $lte: Date.now() } }, { $set: { job: null, failure: "interrupted", updatedAt: Date.now() } })
    for (let i = 0; i < modifiedCount; i++) runEnded("encounter.run", {}, "error", "interrupted")
    return modifiedCount
}
