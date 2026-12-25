import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { loadCampaignStructurer } from "@/features/ai/server/campaign-structurer"
import { logger } from "@/lib/logger"
import { histories, type HistoryDoc } from "../../models/history"
import { instance } from "../materials/uploads"
import { claimed, countResume, runEnded, runStarted } from "../preparation-telemetry"
import { backoff, failureOf, free, LEASE, leased, LostLease } from "../structure/job"
import { suggestNext } from "./future"
import { saveRound } from "./items"
import { commit, type HistoryJob } from "./job"
import { notifyHistory } from "./realtime"
import { rebuild } from "./stages"
import { wakeHistory } from "./wake"

/**
 * Worker do histórico (DND-145), no molde da estruturação: fila no Mongo, posse de 60 s renovada a cada 15 s e espera crescente.
 * O que a IA já respondeu fica guardado e não é pago de novo na retomada.
 */
const ROUNDS = 2
let running = 0

export async function sweepHistories(options: { schedule?: boolean } = {}) {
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
        const next = await histories().findOne({ instance: instance(), state: "running" }, { sort: { next: 1 }, projection: { next: 1 } })
        if (next) wakeHistory(Math.min(30000, Math.max(2000, next.next - Date.now())))
    }
    await Promise.allSettled(jobs)
    if (options.schedule !== false && jobs.length) wakeHistory()
}

async function claim() {
    const now = Date.now()
    const own = { claim: randomUUID(), until: now + LEASE, updatedAt: now }
    const before = await histories().findOneAndUpdate({ instance: instance(), state: "running", ...free(now) }, { $set: own }, { sort: { next: 1 }, returnDocument: "before" })
    return claimed(before, own, before?.generation)
}

async function work(doc: HistoryDoc) {
    const owner = { _id: doc._id, claim: doc.claim!, state: "running" as const }
    await leased(
        () => histories().updateOne(owner, { $set: { until: Date.now() + LEASE } }),
        async (signal) => {
            let job: HistoryJob | undefined
            // `generation`: continuar depois de uma falha é a mesma rodada para o gasto, mas outra medição.
            await runStarted("history.run", doc, { round: doc.generation, since: doc.startedAt }, (metered) => histories().updateOne(owner, { $set: { metered } }))
            try {
                const { settings } = await loadCampaignStructurer()
                job = { doc, claim: doc.claim!, signal, settings }
                await saveRound(job, await (doc.mode === "future" ? suggestNext(job) : rebuild(job)))
                runEnded("history.run", doc, "ok")
            } catch (error) {
                if (job && !(error instanceof LostLease) && !signal.aborted) await fail(job, error).catch(() => undefined)
            }
        },
    )
    await histories().updateOne({ _id: doc._id, claim: doc.claim! }, { $unset: { claim: 1, until: 1 } }).catch(() => undefined)
    await notifyHistory(doc._id, doc.ownerId)
}

/** Repetir só ajuda quando o motivo é passageiro; o que já foi respondido continua guardado. */
async function fail(job: HistoryJob, error: unknown) {
    const { code, final } = failureOf(error)
    // Lido de novo: uma resposta aproveitada nesta passada zerou a conta.
    const attempts = ((await histories().findOne({ _id: job.doc._id }, { projection: { attempts: 1 } }))?.attempts ?? 0) + 1
    logger.warn({ module: "campaign-history", campaignId: job.doc._id, code, attempts, ...(code === "internal" ? { reason: (error as Error)?.name } : {}) }, "Reconstrução do histórico falhou.")
    if (!final && attempts < job.settings.attempts) {
        await commit(job, { attempts, next: Date.now() + backoff(attempts) })
        return countResume("history.run", "automatic")
    }
    await commit(job, { attempts, state: "failed", failure: code, finishedAt: Date.now() }, { bump: true })
    runEnded("history.run", job.doc, "error", code)
}
