import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { defaults } from "@/features/ai/campaign-structurer"
import { loadCampaignStructurer } from "@/features/ai/server/campaign-structurer"
import { logger } from "@/lib/logger"
import { sessionPreps, type PrepContext, type SessionPrepDoc } from "../../models/session-prep"
import { requestAssembly } from "../atlas/assembly/request"
import { freeze, thaw } from "../chapters/frozen"
import { requestDistribution } from "../cast/distribution/request"
import { instance } from "../materials/uploads"
import { notifyPlan } from "../plan/realtime"
import { claimed, countResume, runEnded, runStarted } from "../preparation-telemetry"
import { settleBudget } from "../structure/capacity"
import { roundSpent } from "../structure/costs"
import { backoff, failureOf, free, LEASE, leased, LostLease } from "../structure/job"
import { buildContext } from "./context"
import { commit, operationOf, type PrepJob } from "./job"
import { notifyPreps } from "./realtime"
import { saveRewrite, saveRound } from "./round"
import { prepare, rewrite } from "./stages"
import { wakePreps } from "./wake"

/**
 * Worker da preparação de sessões (DND-130), no molde da de capítulos: fila no Mongo, posse renovada e espera crescente. Cada sessão
 * anda, falha e é retomada sozinha; a que vem depois de outra do mesmo lote só começa quando essa termina.
 */
const ROUNDS = 2
const WAIT = 5000
let running = 0

export async function sweepPreps(options: { schedule?: boolean } = {}) {
    if (mongoose.connection.readyState !== 1) return
    const jobs: Promise<void>[] = []
    while (running < ROUNDS) {
        running++
        const doc = await claim().catch(() => null)
        if (!doc) {
            running--
            break
        }
        jobs.push(work(doc).finally(() => void running--))
    }
    if (options.schedule !== false) {
        const next = await sessionPreps().findOne({ instance: instance(), state: "running" }, { sort: { next: 1 }, projection: { next: 1 } })
        if (next) wakePreps(Math.min(30000, Math.max(2000, next.next - Date.now())))
    }
    await Promise.allSettled(jobs)
    if (options.schedule !== false && jobs.length) wakePreps()
}

async function claim() {
    const now = Date.now()
    const own = { claim: randomUUID(), until: now + LEASE, updatedAt: now }
    const before = await sessionPreps().findOneAndUpdate({ instance: instance(), state: "running", ...free(now) }, { $set: own }, { sort: { next: 1, startedAt: 1 }, returnDocument: "before" })
    return claimed(before, own, before?.generation)
}

async function work(doc: SessionPrepDoc) {
    const owner = { _id: doc._id, claim: doc.claim!, state: "running" as const }
    await leased(
        () => sessionPreps().updateOne(owner, { $set: { until: Date.now() + LEASE } }),
        async (signal) => {
            // Vale desde já: se nem a configuração do agente puder ser lida, a falha é contada, e espera, como qualquer outra.
            const job: PrepJob = { doc, claim: doc.claim!, signal, settings: defaults }
            try {
                job.settings = (await loadCampaignStructurer()).settings
                await run(job)
            } catch (error) {
                if (error instanceof LostLease || signal.aborted) return
                await fail(job, error).catch((reason: unknown) => logger.error({ module: "campaign-sessions", campaignId: doc.campaignId, sessionId: doc._id, reason: (reason as Error)?.name }, "Não foi possível registrar a falha da preparação de sessão."))
            }
        },
    )
    await sessionPreps().updateOne({ _id: doc._id, claim: doc.claim! }, { $unset: { claim: 1, until: 1 } }).catch(() => undefined)
    // Quem esperava por esta sessão confere de novo já.
    await sessionPreps().updateMany({ campaignId: doc.campaignId, waits: doc._id, state: "running", claim: { $exists: false } }, { $set: { next: Date.now() } }).catch(() => undefined)
    await notifyPreps(doc.campaignId, doc.ownerId)
}

/** Espera as sessões do lote que vêm antes; as que falharam ou foram paradas ficam para trás, com aviso. */
async function held(job: PrepJob): Promise<boolean> {
    const { waits, batch, campaignId } = job.doc
    if (!waits.length || job.doc.context) return false
    const rows = await sessionPreps().find({ _id: { $in: waits }, campaignId, batch }, { projection: { state: 1 } }).toArray()
    if (rows.some((row) => row.state === "running")) {
        await commit(job, { next: Date.now() + WAIT })
        return true
    }
    const ready = new Set(rows.filter((row) => row.state === "ready").map((row) => row._id))
    job.doc.alone = waits.filter((id) => !ready.has(id))
    await commit(job, { alone: job.doc.alone })
    return false
}

async function run(job: PrepJob) {
    if (await held(job)) return
    const operation = operationOf(job.doc)
    // `generation`: continuar de onde parou é outra execução da mesma rodada.
    await runStarted(operation, job.doc, { round: job.doc.generation, since: job.doc.next }, (metered) => commit(job, { metered }))
    const budget = await settleBudget(job.doc.budget, job.settings)
    if (budget !== job.doc.budget) await commit(job, { budget })
    job.doc.budget = budget
    if (!job.doc.context) {
        const context = (await thaw<PrepContext>(job.doc)) ?? (await buildContext(job.doc, job.settings))
        job.doc.context = context
        if (!(await freeze(job.doc, context))) await commit(job, { context })
    }
    const { rewrite: wanted, campaignId, ownerId } = job.doc
    if (wanted) {
        await saveRewrite(job, await rewrite(job, wanted))
        return runEnded(operation, job.doc, "ok")
    }
    const generated = await prepare(job)
    await saveRound(job, generated)
    runEnded(operation, job.doc, "ok")
    logger.info({ module: "campaign-sessions", ...generated.counts, seconds: Math.round((Date.now() - job.doc.startedAt) / 1000), ...(await roundSpent("campaign-sessions", campaignId, job.doc.round, job.doc._id)) }, "Preparação de sessão concluída.")
    await notifyPlan(campaignId, ownerId)
    await requestAssembly(campaignId, ownerId, "session")
    await requestDistribution(campaignId, ownerId, job.doc._id)
}

/** Repetir só ajuda quando o motivo é passageiro; o que já foi respondido continua guardado. */
async function fail(job: PrepJob, error: unknown) {
    const { code, final } = failureOf(error)
    // Lido de novo: uma resposta aproveitada nesta passada zerou a conta.
    const attempts = ((await sessionPreps().findOne({ _id: job.doc._id }, { projection: { attempts: 1 } }))?.attempts ?? 0) + 1
    logger.warn({ module: "campaign-sessions", campaignId: job.doc.campaignId, sessionId: job.doc._id, code, attempts, ...(code === "internal" ? { reason: (error as Error)?.name } : {}) }, "Preparação de sessão falhou.")
    if (!final && attempts < job.settings.attempts) {
        await commit(job, { attempts, next: Date.now() + backoff(attempts) })
        return countResume(operationOf(job.doc), "automatic")
    }
    await commit(job, { attempts, state: "failed", failure: code, finishedAt: Date.now() }, { bump: true })
    runEnded(operationOf(job.doc), job.doc, "error", code)
}
