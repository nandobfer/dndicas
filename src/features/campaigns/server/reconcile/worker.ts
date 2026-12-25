import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { defaults } from "@/features/ai/campaign-structurer"
import { loadCampaignStructurer } from "@/features/ai/server/campaign-structurer"
import { logger } from "@/lib/logger"
import { reconcileItems, reconcileRuns, type ReconcileItemDoc, type ReconcileRunDoc } from "../../models/reconcile"
import { instance } from "../materials/uploads"
import { claimed, countResume, runEnded, runStarted } from "../preparation-telemetry"
import { backoff, failureOf, free, LEASE, leased, LostLease } from "../structure/job"
import { lanes } from "../structure/reading"
import { inputOf, rowId, type View } from "./board"
import { commit, type ReconcileJob } from "./job"
import { wanted } from "./queue"
import { notifyReconcile } from "./realtime"
import { loadReconcileSource } from "./source"
import { PER_CALL, proposeFor, type Proposal } from "./stages"
import { wakeReconcile } from "./wake"

/** Worker dos ajustes (DND-134), no molde do de divergências: fila no Mongo, posse renovada e espera crescente. Só grava propostas. */
const RUNS = 1
let running = 0

export async function sweepReconcile(options: { schedule?: boolean } = {}) {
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
        const next = await reconcileRuns().findOne({ instance: instance(), state: "running" }, { sort: { next: 1 }, projection: { next: 1 } })
        if (next) wakeReconcile(Math.min(30000, Math.max(2000, next.next - Date.now())))
    }
    await Promise.allSettled(jobs)
    if (options.schedule !== false && jobs.length) wakeReconcile()
}

async function claim() {
    const now = Date.now()
    const own = { claim: randomUUID(), until: now + LEASE, updatedAt: now }
    return claimed(await reconcileRuns().findOneAndUpdate({ instance: instance(), state: "running", ...free(now) }, { $set: own }, { sort: { next: 1, startedAt: 1 }, returnDocument: "before" }), own)
}

async function work(doc: ReconcileRunDoc) {
    const owner = { _id: doc._id, claim: doc.claim!, state: "running" as const }
    await leased(
        () => reconcileRuns().updateOne(owner, { $set: { until: Date.now() + LEASE } }),
        async (signal) => {
            const job: ReconcileJob = { doc, claim: doc.claim!, signal, settings: defaults }
            await runStarted("reconcile.run", doc, { round: doc.round, since: doc.startedAt }, (metered) => reconcileRuns().updateOne(owner, { $set: { metered } }))
            try {
                job.settings = (await loadCampaignStructurer()).settings
                await run(job)
            } catch (error) {
                if (error instanceof LostLease || signal.aborted) return
                await fail(job, error).catch((reason: unknown) => {
                    if (!(reason instanceof LostLease)) logger.error({ module: "campaign-reconcile", campaignId: doc._id, reason: (reason as Error)?.name }, "Não foi possível registrar a falha dos ajustes da preparação.")
                })
            }
        },
    )
    await reconcileRuns().updateOne({ _id: doc._id, claim: doc.claim! }, { $unset: { claim: 1, until: 1 } }).catch(() => undefined)
    await notifyReconcile(doc._id, doc.ownerId)
}

const finished = (left: number) => ({ state: "ready" as const, left, attempts: 0, finishedAt: Date.now() })

/** Guarda as propostas de um pedido. Se o mestre decidiu algo sobre um item enquanto a IA respondia, vale o que ele fez. */
async function save(job: ReconcileJob, rows: readonly Proposal[], progress: ReconcileRunDoc["progress"], another: boolean) {
    const campaignId = job.doc._id
    await mongoose.connection.transaction(async (session) => {
        // Uma alternativa é um pedido só: ela e o fim da rodada entram juntos, ou a retomada pediria, e pagaria, mais uma.
        await commit(job, another ? { progress, ...finished(0) } : { progress }, { session, bump: another })
        for (const { view, action, fields, reason, evidence } of rows) {
            const { target, now, pending } = view
            const before = (await reconcileItems().findOne({ _id: rowId(campaignId, target.id) }, { session })) ?? undefined
            const next: Omit<ReconcileItemDoc, "_id" | "revision"> = {
                campaignId, targetId: target.id, kind: target.kind, input: inputOf(view), marks: pending.map((cause) => cause.mark), base: now, action, fields, edit: null, reason, evidence, state: "open", updatedAt: Date.now(),
                earlier: another && before ? [...before.earlier, before.fields].filter((row) => Object.keys(row).length).slice(-4) : [],
            }
            if (!before) await reconcileItems().insertOne({ _id: rowId(campaignId, target.id), ...next, revision: 1 }, { session })
            else if (before.state === "applied" || before.revision === view.item?.revision) await reconcileItems().replaceOne({ _id: before._id }, { ...next, revision: before.revision + 1 }, { session })
        }
    })
    await notifyReconcile(campaignId, job.doc.ownerId)
}

const chunks = <T>(rows: readonly T[], size: number) => Array.from({ length: Math.ceil(rows.length / size) }, (_, i) => rows.slice(i * size, (i + 1) * size))

async function run(job: ReconcileJob) {
    const { places, target } = job.doc.request
    const state = await loadReconcileSource(job.doc._id)
    const one = target && state.views.get(target.id)
    const { now, left } = target ? { now: one && !one.target.hold && one.pending.length ? [one] : [], left: 0 } : wanted(state.views, places)
    const asks: { placeId: string; views: readonly View[] }[] = [...Map.groupBy(now, (view) => view.target.placeId)].flatMap(([placeId, views]) => chunks(views, PER_CALL).map((views) => ({ placeId, views })))
    let done = 0
    await commit(job, { progress: { done, total: Math.max(1, asks.length) } })
    await lanes(asks, job.settings.concurrency, async ({ placeId, views }) => {
        const rows = await proposeFor(job, state, placeId, views, target ? { guidance: target.guidance } : undefined)
        await save(job, rows, { done: ++done, total: asks.length }, Boolean(target))
    })
    if (!target || !asks.length) await commit(job, finished(left), { bump: true })
    runEnded("reconcile.run", job.doc, "ok")
}

/** Repetir só ajuda quando o motivo é passageiro; o que já foi respondido continua guardado. */
async function fail(job: ReconcileJob, error: unknown) {
    const { code, final } = failureOf(error)
    const attempts = ((await reconcileRuns().findOne({ _id: job.doc._id }, { projection: { attempts: 1 } }))?.attempts ?? 0) + 1
    logger.warn({ module: "campaign-reconcile", campaignId: job.doc._id, code, attempts, ...(code === "internal" ? { reason: (error as Error)?.name } : {}) }, "Ajustes da preparação falharam.")
    if (!final && attempts < job.settings.attempts) {
        await commit(job, { attempts, next: Date.now() + backoff(attempts) })
        return countResume("reconcile.run", "automatic")
    }
    await commit(job, { attempts, state: "failed", failure: code, finishedAt: Date.now() }, { bump: true })
    runEnded("reconcile.run", job.doc, "error", code)
}
