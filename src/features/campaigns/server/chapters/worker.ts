import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { loadCampaignStructurer } from "@/features/ai/server/campaign-structurer"
import { logger } from "@/lib/logger"
import { chapterPreps, type ChapterPrepDoc } from "../../models/chapters"
import { instance } from "../materials/uploads"
import { backoff, failureOf, free, LEASE, leased, LostLease } from "../structure/job"
import { buildContext } from "./context"
import { commit, type ChapterJob } from "./job"
import { notifyChapters } from "./realtime"
import { saveRedo, saveRound } from "./round"
import { prepare, rewrite } from "./stages"
import { wakeChapters } from "./wake"

/**
 * Worker da preparação de capítulos (DND-129), no molde da estruturação: fila no Mongo, posse renovada e espera crescente. Cada
 * capítulo anda, falha e é retomado sozinho; o que depende de outro do mesmo lote só começa depois dele.
 */
const ROUNDS = 2
const WAIT = 5000
let running = 0

export async function sweepChapters(options: { schedule?: boolean } = {}) {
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
        const next = await chapterPreps().findOne({ instance: instance(), state: "running" }, { sort: { next: 1 }, projection: { next: 1 } })
        if (next) wakeChapters(Math.min(30000, Math.max(2000, next.next - Date.now())))
    }
    await Promise.allSettled(jobs)
    if (options.schedule !== false && jobs.length) wakeChapters()
}

async function claim() {
    const now = Date.now()
    return chapterPreps().findOneAndUpdate({ instance: instance(), state: "running", ...free(now) }, { $set: { claim: randomUUID(), until: now + LEASE, updatedAt: now } }, { sort: { next: 1, startedAt: 1 }, returnDocument: "after" })
}

async function work(doc: ChapterPrepDoc) {
    const owner = { _id: doc._id, claim: doc.claim!, state: "running" as const }
    await leased(
        () => chapterPreps().updateOne(owner, { $set: { until: Date.now() + LEASE } }),
        async (signal) => {
            let job: ChapterJob | undefined
            try {
                const { settings } = await loadCampaignStructurer()
                job = { doc, claim: doc.claim!, signal, settings }
                await run(job)
            } catch (error) {
                if (job && !(error instanceof LostLease) && !signal.aborted) await fail(job, error).catch(() => undefined)
            }
        },
    )
    await chapterPreps().updateOne({ _id: doc._id, claim: doc.claim! }, { $unset: { claim: 1, until: 1 } }).catch(() => undefined)
    // Quem esperava por este capítulo confere de novo já.
    await chapterPreps().updateMany({ campaignId: doc.campaignId, waits: doc._id, state: "running", claim: { $exists: false } }, { $set: { next: Date.now() } }).catch(() => undefined)
    await notifyChapters(doc.campaignId, doc.ownerId)
}

/** Espera os capítulos do lote de que este depende; os que falharam ou foram parados ficam para trás, com aviso. */
async function held(job: ChapterJob): Promise<boolean> {
    const { waits, batch, campaignId } = job.doc
    if (!waits.length || job.doc.context) return false
    const rows = await chapterPreps().find({ _id: { $in: waits }, campaignId, batch }, { projection: { state: 1 } }).toArray()
    if (rows.some((row) => row.state === "running")) {
        await commit(job, { next: Date.now() + WAIT })
        return true
    }
    const ready = new Set(rows.filter((row) => row.state === "ready").map((row) => row._id))
    job.doc.alone = waits.filter((id) => !ready.has(id))
    await commit(job, { alone: job.doc.alone })
    return false
}

async function run(job: ChapterJob) {
    if (await held(job)) return
    if (!job.doc.context) {
        const { context, known } = await buildContext(job.doc)
        Object.assign(job.doc, { context, known })
        await commit(job, { context, known })
    }
    const { redo } = job.doc
    if (redo) return saveRedo(job, redo.part, await rewrite(job, redo.part, redo.guidance))
    await saveRound(job, await prepare(job))
}

/** Repetir só ajuda quando o motivo é passageiro; o que já foi respondido continua guardado. */
async function fail(job: ChapterJob, error: unknown) {
    const { code, final } = failureOf(error)
    // Lido de novo: uma resposta aproveitada nesta passada zerou a conta.
    const attempts = ((await chapterPreps().findOne({ _id: job.doc._id }, { projection: { attempts: 1 } }))?.attempts ?? 0) + 1
    logger.warn({ module: "campaign-chapters", campaignId: job.doc.campaignId, chapterId: job.doc._id, code, attempts, ...(code === "internal" ? { reason: (error as Error)?.name } : {}) }, "Preparação de capítulo falhou.")
    if (!final && attempts < job.settings.attempts) return commit(job, { attempts, next: Date.now() + backoff(attempts) })
    await commit(job, { attempts, state: "failed", failure: code, finishedAt: Date.now() }, { bump: true })
}
