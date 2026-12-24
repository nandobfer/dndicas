import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { defaults, type CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import { loadCampaignStructurer } from "@/features/ai/server/campaign-structurer"
import { logger } from "@/lib/logger"
import { isAnalysing } from "../../../cast/distribution/constants"
import { outcomesWithoutScene } from "../../../cast/distribution/reconcile"
import { distributions, type DistributionDoc } from "../../../models/cast-distribution"
import { ownerTransaction } from "../../journal/entries"
import { instance } from "../../materials/uploads"
import { backoff, free, LEASE, leased, LostLease } from "../../structure/job"
import { notifyCast } from "../realtime"
import { syncCast } from "../sync"
import { analyseScene, pendingAnalysis, placementOf, type AnalysisJob, type AnalysisResult } from "./ai"
import { distributeScene } from "./apply"
import { loadBoard, loadDistribution, planScene, type Distribution } from "./load"
import { measureDistribution, measurePlacement } from "./metrics"
import { queueAnalyses } from "./queue"
import { wakeDistributions } from "./wake"

/** Worker da distribuição (DND-157), no molde da montagem do atlas: fila no Mongo, posse renovada e espera crescente. */
const ROUNDS = 2
let running = 0

export async function sweepDistributions(options: { schedule?: boolean } = {}) {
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
        const next = await distributions().findOne({ instance: instance(), busy: true }, { sort: { next: 1 }, projection: { next: 1 } })
        if (next) wakeDistributions(Math.min(30000, Math.max(2000, next.next - Date.now())))
    }
    await Promise.allSettled(jobs)
    if (options.schedule !== false && jobs.length) wakeDistributions()
}

async function claim() {
    const now = Date.now()
    return distributions().findOneAndUpdate({ instance: instance(), busy: true, ...free(now) }, { $set: { claim: randomUUID(), until: now + LEASE, updatedAt: now } }, { sort: { next: 1 }, returnDocument: "after" })
}

async function work(doc: DistributionDoc) {
    const owner = { _id: doc._id, claim: doc.claim!, busy: true }
    await leased(
        () => distributions().updateOne(owner, { $set: { until: Date.now() + LEASE } }),
        async (signal) => {
            const job: AnalysisJob = { doc, claim: doc.claim!, signal, settings: defaults }
            try {
                job.settings = (await loadCampaignStructurer()).settings
                await run(job)
            } catch (error) {
                if (error instanceof LostLease || signal.aborted) return
                await fail(job, error).catch((reason: unknown) => logger.error({ module: "campaign-distribution", campaignId: doc.campaignId, reason: (reason as Error)?.name }, "Não foi possível registrar a falha da distribuição do elenco."))
            }
        },
    )
    await distributions().updateOne({ _id: doc._id, claim: doc.claim! }, { $unset: { claim: 1, until: 1 } }).catch(() => undefined)
    await notifyCast(doc.campaignId, doc.ownerId)
}

/** O pedido de agora, se a posse ainda é desta passada. */
async function current({ doc, claim, signal }: AnalysisJob) {
    const now = signal.aborted ? null : await distributions().findOne({ _id: doc._id, claim, busy: true })
    if (!now) throw new LostLease()
    return now
}

async function run(job: AnalysisJob) {
    for (;;) {
        const doc = await current(job)
        await distribute(job)
        if (doc.auto) await authorise(job, doc.auto)
        const start = Date.now(), results: AnalysisResult[] = []
        try {
            for (;;) {
                const analysis = pendingAnalysis(await current(job))
                if (!analysis) break
                results.push(await analyseScene(job, analysis))
                await notifyCast(doc.campaignId, doc.ownerId)
            }
        } finally {
            // Interrompido no meio, o que já foi analisado também conta.
            if (results.length) await measurePlacement(doc, Date.now() - start, results)
        }
        // Algo mudou durante a passada: `asked` ou uma análise nova pedem outra volta.
        const saved = await distributions().updateOne(
            { _id: doc._id, claim: job.claim, busy: true, asked: doc.asked, analyses: { $not: { $elemMatch: { state: { $in: ["queued", "sent"] } } } } },
            { $set: { busy: false, failed: false, attempts: 0, done: doc.asked, updatedAt: Date.now() } },
        )
        if (saved.matchedCount) return
    }
}

/** Uma transação por cena: a falha numa não desfaz as outras. */
async function distribute({ doc, signal }: AnalysisJob) {
    const { campaignId, ownerId: userId } = doc, start = Date.now()
    const read = () => ownerTransaction(campaignId, userId, (_viewer, session) => loadDistribution(campaignId, doc._id, session))
    // A sessão saiu do plano: não há o que distribuir.
    if (!(await read())) return
    // Grava quem acabou de entrar no roteiro: a chave dele não pode mudar entre uma passada e outra.
    await syncCast({ campaignId, userId, status: "active" }, doc._id)
    const state = await read()
    if (!state) return
    // Quem ainda não tem mapa também conta: é o que falta para a sessão ficar pronta.
    const outcomes = outcomesWithoutScene(state.occurrences, state.records)
    let scenes = 0, changes = 0
    for (const [sceneId, scene] of state.scenes) {
        if (signal.aborted) throw new LostLease()
        if (scene.blocked) continue
        const result = await distributeScene({ campaignId, userId }, doc._id, sceneId)
        if (!result) continue
        scenes++
        changes += result.plan.changes.length
        outcomes.push(...result.plan.outcomes)
    }
    await measureDistribution({ ms: Date.now() - start, scenes, changes, outcomes })
}

/** A autorização dada no preparo vale uma análise por cena, só quando ela já tem mapa e todas as fichas. */
async function authorise(job: AnalysisJob, auto: NonNullable<DistributionDoc["auto"]>) {
    const { campaignId, ownerId, _id } = job.doc
    const ready = await ownerTransaction(campaignId, ownerId, async (_viewer, session) => {
        const state = await loadDistribution(campaignId, _id, session)
        const out: string[] = []
        for (const [sceneId, scene] of state?.scenes ?? []) if (!scene.blocked && !auto.done.includes(sceneId) && (await isReady(state!, sceneId, job.settings, session))) out.push(sceneId)
        return out
    })
    if (ready.length) await queueAnalyses(_id, ready.map((sceneId) => ({ sceneId, quote: null })), auto.model, true)
}
async function isReady(state: Distribution, sceneId: string, settings: CampaignStructurerSettings, session: mongoose.ClientSession) {
    const board = await loadBoard(state, sceneId, session)
    if (!board || planScene(state, board, { newId: randomUUID }).outcomes.some((row) => row.situation === "waiting-sheet")) return false
    // Grande demais também conta como pronta: a análise registra o motivo, em vez de esperar para sempre.
    return placementOf(state, board, settings.structurer.instructions, session).then((row) => !!row, () => true)
}

async function fail(job: AnalysisJob, error: unknown) {
    const { doc, claim, settings } = job
    const now = await distributions().findOne({ _id: doc._id, claim }, { projection: { attempts: 1, analyses: 1 } })
    if (!now) return
    const attempts = now.attempts + 1, over = attempts >= settings.attempts
    logger.warn({ module: "campaign-distribution", campaignId: doc.campaignId, attempts, reason: (error as Error)?.name }, "Distribuição do elenco falhou.")
    await distributions().updateOne(
        { _id: doc._id, claim, busy: true },
        {
            $set: {
                attempts,
                updatedAt: Date.now(),
                ...(over ? { busy: false, failed: true, analyses: now.analyses.map((row) => (isAnalysing(row.state) ? { ...row, state: "failed" as const, failure: row.state === "sent" ? ("interrupted" as const) : ("internal" as const) } : row)) } : { next: Date.now() + backoff(attempts) }),
            },
        },
    )
}
