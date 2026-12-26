import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { defaults } from "@/features/ai/campaign-structurer"
import { loadCampaignStructurer } from "@/features/ai/server/campaign-structurer"
import { logger } from "@/lib/logger"
import { chapterPreps, type ChapterPrepDoc } from "../../models/chapters"
import { instance } from "../materials/uploads"
import { claimed, countFit, countResume, runEnded, runStarted } from "../preparation-telemetry"
import { settleBudget } from "../structure/capacity"
import { roundSpent } from "../structure/costs"
import { backoff, failureOf, free, LEASE, leased, LostLease } from "../structure/job"
import { buildContext } from "./context"
import { freeze, thaw } from "./frozen"
import { commit, operationOf, type ChapterJob } from "./job"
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
    const own = { claim: randomUUID(), until: now + LEASE, updatedAt: now }
    const before = await chapterPreps().findOneAndUpdate({ instance: instance(), state: "running", ...free(now) }, { $set: own }, { sort: { next: 1, startedAt: 1 }, returnDocument: "before" })
    return claimed(before, own, before?.generation)
}

async function work(doc: ChapterPrepDoc) {
    const owner = { _id: doc._id, claim: doc.claim!, state: "running" as const }
    await leased(
        () => chapterPreps().updateOne(owner, { $set: { until: Date.now() + LEASE } }),
        async (signal) => {
            // Vale desde já: se nem a configuração do agente puder ser lida, a falha é contada, e espera, como qualquer outra.
            const job: ChapterJob = { doc, claim: doc.claim!, signal, settings: defaults }
            try {
                job.settings = (await loadCampaignStructurer()).settings
                await run(job)
            } catch (error) {
                if (error instanceof LostLease || signal.aborted) return
                await fail(job, error).catch((reason: unknown) => logger.error({ module: "campaign-chapters", campaignId: doc.campaignId, chapterId: doc._id, reason: (reason as Error)?.name }, "Não foi possível registrar a falha da preparação de capítulo."))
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
    const operation = operationOf(job.doc)
    // `generation`: continuar de onde parou é outra execução da mesma rodada.
    await runStarted(operation, job.doc, { round: job.doc.generation, since: job.doc.next }, (metered) => commit(job, { metered }))
    const budget = await settleBudget(job.doc.budget, job.settings)
    if (budget !== job.doc.budget) await commit(job, { budget })
    job.doc.budget = budget
    if (!job.doc.context?.sources) {
        const kept = await thaw<Awaited<ReturnType<typeof buildContext>>>(job.doc)
        const { context, known } = kept ?? (await buildContext(job.doc, job.settings))
        Object.assign(job.doc, { context, known })
        const apart = kept !== null || (await freeze(job.doc, { context, known }))
        await commit(job, { context: apart ? null : context, known })
    }
    const { redo } = job.doc
    if (redo) {
        await saveRedo(job, redo.part, await rewrite(job, redo.part, redo.guidance))
        return runEnded(operation, job.doc, "ok")
    }
    const generated = await prepare(job)
    const fit = await saveRound(job, generated)
    runEnded(operation, job.doc, "ok")
    if (fit) countFit("chapters", fit)
    const { campaignId, _id: chapterId, round, startedAt } = job.doc
    // Só contagens: nem campanha, nem nomes, nem textos.
    logger.info({ module: "campaign-chapters", ...generated.counts, seconds: Math.round((Date.now() - startedAt) / 1000), ...(await roundSpent("campaign-chapters", campaignId, round, chapterId)) }, "Preparação de capítulo concluída.")
}

/** Repetir só ajuda quando o motivo é passageiro; o que já foi respondido continua guardado. */
async function fail(job: ChapterJob, error: unknown) {
    const { code, final } = failureOf(error)
    // Lido de novo: uma resposta aproveitada nesta passada zerou a conta.
    const attempts = ((await chapterPreps().findOne({ _id: job.doc._id }, { projection: { attempts: 1 } }))?.attempts ?? 0) + 1
    logger.warn({ module: "campaign-chapters", campaignId: job.doc.campaignId, chapterId: job.doc._id, code, attempts, ...(code === "internal" ? { reason: (error as Error)?.name } : {}) }, "Preparação de capítulo falhou.")
    if (!final && attempts < job.settings.attempts) {
        await commit(job, { attempts, next: Date.now() + backoff(attempts) })
        return countResume(operationOf(job.doc), "automatic")
    }
    await commit(job, { attempts, state: "failed", failure: code, finishedAt: Date.now() }, { bump: true })
    runEnded(operationOf(job.doc), job.doc, "error", code)
}
