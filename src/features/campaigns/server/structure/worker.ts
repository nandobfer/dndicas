import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { loadCampaignStructurer } from "@/features/ai/server/campaign-structurer"
import { logger } from "@/lib/logger"
import { identifications, structures, structureStages, type StructureDoc } from "../../models/structure"
import type { StructureFailure } from "../../structure/constants"
import { instance } from "../materials/uploads"
import { runIdentification } from "./identify"
import { loadItems, saveRedo, saveRound } from "./items"
import { commit, LEASE, LostLease, StageError, type Job } from "./job"
import { notifyStructure } from "./realtime"
import { generate, regenerate } from "./stages"
import { wakeStructure } from "./wake"

/**
 * Worker da estruturação (DND-128), no molde dos materiais: fila no Mongo, posse de 60 s renovada a cada 15 s e espera
 * crescente. A unidade de retomada é o pedido à IA: o que já foi respondido fica guardado e não é pago de novo.
 */
const RENEW = 15000
const ROUNDS = 2
const TEXTS = 2
/** Respostas guardadas para refazer sem pagar; depois disso, saem. */
const KEEP = 30 * 86400_000
const running = { rounds: 0, texts: 0 }
const backoff = (attempts: number) => Math.min(60000, 2000 * 2 ** Math.max(0, attempts))
const free = (now: number) => ({ next: { $lte: now }, $or: [{ until: { $exists: false } }, { until: { $lte: now } }] })

export async function sweepStructures(options: { schedule?: boolean } = {}) {
    if (mongoose.connection.readyState !== 1) return
    const jobs = [...(await take("rounds", ROUNDS, round)), ...(await take("texts", TEXTS, text))]
    if (options.schedule !== false) {
        const waiting = { instance: instance(), state: "running" as const }
        const next = (await Promise.all([structures().findOne(waiting, { sort: { next: 1 }, projection: { next: 1 } }), identifications().findOne(waiting, { sort: { next: 1 }, projection: { next: 1 } })])).flatMap((row) => row?.next ?? [])
        if (next.length) wakeStructure(Math.min(30000, Math.max(2000, Math.min(...next) - Date.now())))
    }
    await Promise.allSettled(jobs)
    if (options.schedule !== false && jobs.length) wakeStructure()
}

async function take(lane: keyof typeof running, max: number, claim: () => Promise<(() => Promise<void>) | null>) {
    const jobs: Promise<void>[] = []
    while (running[lane] < max) {
        running[lane]++
        const work = await claim().catch(() => null)
        if (!work) {
            running[lane]--
            break
        }
        jobs.push(work().finally(() => void running[lane]--))
    }
    return jobs
}

/** Mantém a posse enquanto `run` trabalha; o sinal cai quando outra passada, ou o mestre, a toma. */
async function leased(renew: () => Promise<{ matchedCount: number }>, run: (signal: AbortSignal) => Promise<void>) {
    const lease = new AbortController()
    const timer = setInterval(
        () =>
            void renew()
                .then((result) => {
                    if (!result.matchedCount) lease.abort()
                })
                .catch(() => {}),
        RENEW,
    )
    timer.unref?.()
    try {
        await run(lease.signal)
    } finally {
        clearInterval(timer)
    }
}

async function round() {
    const now = Date.now()
    const doc = await structures().findOneAndUpdate({ instance: instance(), state: "running", ...free(now) }, { $set: { claim: randomUUID(), until: now + LEASE, updatedAt: now } }, { sort: { next: 1 }, returnDocument: "after" })
    return doc && (() => work(doc))
}

async function work(doc: StructureDoc) {
    const owner = { _id: doc._id, claim: doc.claim!, state: "running" as const }
    await leased(
        () => structures().updateOne(owner, { $set: { until: Date.now() + LEASE } }),
        async (signal) => {
            let job: Job | undefined
            try {
                const { settings } = await loadCampaignStructurer()
                job = { doc, claim: doc.claim!, signal, settings }
                await run(job)
            } catch (error) {
                if (job && !(error instanceof LostLease) && !signal.aborted) await fail(job, error).catch(() => undefined)
            }
        },
    )
    await structures().updateOne({ _id: doc._id, claim: doc.claim! }, { $unset: { claim: 1, until: 1 } }).catch(() => undefined)
    await notifyStructure(doc._id, doc.ownerId)
}

async function run(job: Job) {
    const { redo, _id: campaignId } = job.doc
    if (redo) {
        const items = await loadItems(campaignId)
        const item = items.find((row) => row.id === redo.item)
        if (item) return saveRedo(job, item.id, await regenerate(job, item, items, redo.guidance))
        return commit(job, { state: "ready" }, { unset: ["redo", "failure"], bump: true })
    }
    await saveRound(job, await generate(job))
    await structureStages().deleteMany({ campaignId, updatedAt: { $lt: Date.now() - KEEP } })
}

/** Repetir só ajuda quando o motivo é passageiro; o que já foi respondido continua guardado. */
async function fail(job: Job, error: unknown) {
    const { code, final } = failureOf(error)
    // Lido de novo: uma resposta aproveitada nesta passada zerou a conta.
    const attempts = ((await structures().findOne({ _id: job.doc._id }, { projection: { attempts: 1 } }))?.attempts ?? 0) + 1
    logger.warn({ module: "campaign-structure", campaignId: job.doc._id, code, attempts, ...(code === "internal" ? { reason: (error as Error)?.name } : {}) }, "Estruturação da campanha falhou.")
    if (!final && attempts < job.settings.attempts) return commit(job, { attempts, next: Date.now() + backoff(attempts) })
    await commit(job, { attempts, state: "failed", failure: code, finishedAt: Date.now() }, { bump: true })
}
const failureOf = (error: unknown): { code: StructureFailure; final: boolean } => (error instanceof StageError ? error : { code: "internal", final: false })

async function text() {
    const now = Date.now()
    const doc = await identifications().findOneAndUpdate({ instance: instance(), state: "running", ...free(now) }, { $set: { claim: randomUUID(), until: now + LEASE } }, { sort: { next: 1 }, returnDocument: "after" })
    if (!doc) return null
    const owner = { _id: doc._id, claim: doc.claim! }
    return () =>
        leased(
            () => identifications().updateOne(owner, { $set: { until: Date.now() + LEASE } }),
            async (signal) => {
                const { settings } = await loadCampaignStructurer()
                const result = await runIdentification(doc, settings, signal).then(
                    (output) => ({ state: "done" as const, output }),
                    (error: unknown) => {
                        const { code, final } = failureOf(error)
                        const attempts = doc.attempts + 1
                        return final || attempts >= settings.attempts ? { state: "failed" as const, failure: code, attempts } : { attempts, next: Date.now() + backoff(attempts) }
                    },
                )
                if (!signal.aborted) await identifications().updateOne(owner, { $set: result, $unset: { claim: 1, until: 1 } })
                await notifyStructure(doc.campaignId, doc.ownerId)
            },
        )
}
