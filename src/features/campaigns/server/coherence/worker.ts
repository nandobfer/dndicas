import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { defaults } from "@/features/ai/campaign-structurer"
import { loadCampaignStructurer } from "@/features/ai/server/campaign-structurer"
import { logger } from "@/lib/logger"
import { COHERENCE_LIMITS as L } from "../../coherence/constants"
import { hypothesisProblem } from "../../coherence/hypothesis"
import { simulate } from "../../coherence/simulate"
import { coherenceReadings, coherenceRuns, simulations, type CoherenceRunDoc } from "../../models/coherence"
import { instance } from "../materials/uploads"
import { claimed, countResume, runEnded, runsCancelled, runStarted } from "../preparation-telemetry"
import { backoff, failureOf, free, LEASE, leased, LostLease, StageError } from "../structure/job"
import { commit, progress, type CoherenceJob, operationOf } from "./job"
import { notifyCoherence } from "./realtime"
import { loadCoherence } from "./source"
import { readSimulation, readUnit, simulationStamp } from "./stages"
import { wakeCoherence } from "./wake"

/**
 * Worker da leitura por IA (DND-143), no molde do dos arcos: fila no Mongo, posse renovada e espera crescente. As regras não passam por aqui:
 * sem ele, a verificação e a simulação continuam funcionando.
 */
const RUNS = 1
/** Leituras pagas ao mesmo tempo. */
const TOGETHER = 3
let running = 0

export async function sweepCoherence(options: { schedule?: boolean } = {}) {
    if (mongoose.connection.readyState !== 1) return
    const jobs: Promise<void>[] = []
    while (running < RUNS) {
        running++
        const doc = await claim().catch(() => null)
        if (!doc) {
            running--
            break
        }
        jobs.push(work(doc).finally(() => void running--))
    }
    if (options.schedule !== false) {
        const next = await coherenceRuns().findOne({ instance: instance(), state: "running" }, { sort: { next: 1 }, projection: { next: 1 } })
        if (next) wakeCoherence(Math.min(30000, Math.max(2000, next.next - Date.now())))
    }
    await Promise.allSettled(jobs)
    if (options.schedule !== false && jobs.length) wakeCoherence()
}

async function claim() {
    const now = Date.now()
    const own = { claim: randomUUID(), until: now + LEASE, updatedAt: now }
    return claimed(await coherenceRuns().findOneAndUpdate({ instance: instance(), state: "running", ...free(now) }, { $set: own }, { sort: { next: 1, startedAt: 1 }, returnDocument: "before" }), own)
}

async function work(doc: CoherenceRunDoc) {
    const owner = { _id: doc._id, claim: doc.claim!, state: "running" as const }
    await leased(
        () => coherenceRuns().updateOne(owner, { $set: { until: Date.now() + LEASE } }),
        async (signal) => {
            const job: CoherenceJob = { doc, claim: doc.claim!, signal, settings: defaults }
            try {
                job.settings = (await loadCampaignStructurer()).settings
                await (doc.simulation ? analyzeSimulation(job, doc.simulation.revision) : readAll(job))
            } catch (error) {
                if (error instanceof LostLease || signal.aborted) return
                await fail(job, error).catch((reason: unknown) => {
                    if (!(reason instanceof LostLease)) logger.error({ module: "campaign-coherence", campaignId: doc._id, reason: (reason as Error)?.name }, "Não foi possível registrar a falha da leitura de coerência.")
                })
            }
        },
    )
    await coherenceRuns().updateOne({ _id: doc._id, claim: doc.claim! }, { $unset: { claim: 1, until: 1 } }).catch(() => undefined)
    await notifyCoherence(doc._id, doc.ownerId)
}

const finish = (job: CoherenceJob, left = 0) => commit(job, { state: "ready", left, attempts: 0, finishedAt: Date.now() }, { bump: true })

const started = (job: CoherenceJob) => runStarted(operationOf(job.doc), job.doc, { round: job.doc.round, since: job.doc.startedAt }, (metered) => commit(job, { metered }))
async function done(job: CoherenceJob, left = 0) {
    await finish(job, left)
    runEnded(operationOf(job.doc), job.doc, "ok")
}

/** Cada cena, NPC ou missão é gravada assim que fica pronta: parar ou falhar no meio não perde o que já foi pago. */
async function readAll(job: CoherenceJob) {
    const campaignId = job.doc._id
    await started(job)
    const { units, unread } = await loadCoherence(campaignId)
    const batch = unread.slice(0, L.readings)
    if (!units.length) throw new StageError("empty", true)
    for (let i = 0; i < batch.length; i += TOGETHER) {
        await progress(job, batch[i]!.kind, i, batch.length)
        const rows = await Promise.allSettled(
            batch.slice(i, i + TOGETHER).map(async (unit) => {
                const readings = await readUnit(job, unit)
                await mongoose.connection.transaction(async (session) => {
                    await commit(job, {}, { session })
                    await coherenceReadings().replaceOne({ _id: `${campaignId}:${unit.id}` }, { campaignId, unit: unit.id, stamp: unit.stamp, readings, createdAt: Date.now() }, { upsert: true, session })
                })
            }),
        )
        const failed = rows.find((row) => row.status === "rejected")
        if (failed) throw failed.reason
    }
    await commit(job, {})
    await coherenceReadings().deleteMany({ campaignId, unit: { $nin: units.map((unit) => unit.id) } })
    await done(job, unread.length - batch.length)
}

/** O mestre saiu da simulação ou trocou a hipótese, ou ela deixou de valer: não há o que analisar, e o pedido termina como cancelado. */
async function gone(job: CoherenceJob) {
    await finish(job)
    runsCancelled(operationOf(job.doc))
}
async function analyzeSimulation(job: CoherenceJob, revision: number) {
    const campaignId = job.doc._id
    const doc = await simulations().findOne({ _id: campaignId, revision })
    if (!doc) return gone(job)
    await progress(job, "simulation", 0, 1)
    const { base } = await loadCoherence(campaignId)
    if (hypothesisProblem(base, doc.hypothesis)) return gone(job)
    await started(job)
    const result = simulate(base, doc.hypothesis)
    const stamp = simulationStamp(result, doc.context)
    // Uma retomada depois de gravar não paga de novo pela mesma análise.
    if (doc.reading?.stamp === stamp) return done(job)
    const ideas = await readSimulation(job, result, doc.context)
    await mongoose.connection.transaction(async (session) => {
        await commit(job, {}, { session })
        await simulations().updateOne({ _id: campaignId, revision }, { $set: { reading: { stamp, ideas } } }, { session })
    })
    await done(job)
}

/** Repetir só ajuda quando o motivo é passageiro; o que já foi respondido continua guardado. */
async function fail(job: CoherenceJob, error: unknown) {
    const { code, final } = failureOf(error)
    const attempts = ((await coherenceRuns().findOne({ _id: job.doc._id }, { projection: { attempts: 1 } }))?.attempts ?? 0) + 1
    logger.warn({ module: "campaign-coherence", campaignId: job.doc._id, code, attempts, ...(code === "internal" ? { reason: (error as Error)?.name } : {}) }, "Leitura de coerência falhou.")
    if (!final && attempts < job.settings.attempts) {
        await commit(job, { attempts, next: Date.now() + backoff(attempts) })
        return countResume(operationOf(job.doc), "automatic")
    }
    await commit(job, { attempts, state: "failed", failure: code, finishedAt: Date.now() }, { bump: true })
    runEnded(operationOf(job.doc), job.doc, "error", code)
}
