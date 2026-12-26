import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { loadCampaignStructurer } from "@/features/ai/server/campaign-structurer"
import { logger } from "@/lib/logger"
import { identifications, structures, structureStages, type StructureDoc } from "../../models/structure"
import { instance } from "../materials/uploads"
import { claimed, countFit, countResume, runEnded, runStarted } from "../preparation-telemetry"
import { runIdentification } from "./identify"
import { loadItems, saveRedo, saveRound } from "./items"
import { backoff, commit, failureOf, free, LEASE, leased, LostLease, operationOf, type Job } from "./job"
import { notifyStructure } from "./realtime"
import { roundSpent } from "./costs"
import { generate, regenerate } from "./stages"
import { wakeStructure } from "./wake"

/**
 * Worker da estruturação (DND-128), no molde dos materiais: fila no Mongo, posse de 60 s renovada a cada 15 s e espera
 * crescente. A unidade de retomada é o pedido à IA: o que já foi respondido fica guardado e não é pago de novo.
 */
const ROUNDS = 2
const TEXTS = 2
/** Respostas guardadas para refazer sem pagar; depois disso, saem. */
const KEEP = 30 * 86400_000
const running = { rounds: 0, texts: 0 }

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

async function round() {
    const now = Date.now()
    const own = { claim: randomUUID(), until: now + LEASE, updatedAt: now }
    const before = await structures().findOneAndUpdate({ instance: instance(), state: "running", ...free(now) }, { $set: own }, { sort: { next: 1 }, returnDocument: "before" })
    const doc = claimed(before, own, before?.generation)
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
    const operation = operationOf(job.doc)
    // `generation`: continuar de onde parou é outra execução da mesma rodada.
    await runStarted(operation, job.doc, { round: job.doc.generation, since: job.doc.next }, (metered) => commit(job, { metered }))
    if (redo) {
        const items = await loadItems(campaignId)
        const item = items.find((row) => row.id === redo.item)
        if (item) await saveRedo(job, item.id, await regenerate(job, item, items, redo.guidance))
        else await commit(job, { state: "ready" }, { unset: ["redo", "failure"], bump: true })
        return runEnded(operation, job.doc, item ? "ok" : "refused")
    }
    const result = await generate(job)
    const saved = await saveRound(job, result)
    runEnded(operation, job.doc, "ok")
    if (saved.fit) countFit("structure", saved.fit)
    // Só contagens: nem campanha, nem nomes, nem textos.
    logger.info({ module: "campaign-structure", ...result.counts, ...saved, seconds: Math.round((Date.now() - job.doc.startedAt) / 1000), ...(await roundSpent("campaign-structure", campaignId, job.doc.round ?? 0)) }, "Estruturação concluída.")
    await structureStages().deleteMany({ campaignId, updatedAt: { $lt: Date.now() - KEEP } })
}

/** Repetir só ajuda quando o motivo é passageiro; o que já foi respondido continua guardado. */
async function fail(job: Job, error: unknown) {
    const { code, final } = failureOf(error)
    // Lido de novo: uma resposta aproveitada nesta passada zerou a conta.
    const attempts = ((await structures().findOne({ _id: job.doc._id }, { projection: { attempts: 1 } }))?.attempts ?? 0) + 1
    logger.warn({ module: "campaign-structure", campaignId: job.doc._id, code, attempts, ...(code === "internal" ? { reason: (error as Error)?.name } : {}) }, "Estruturação da campanha falhou.")
    if (!final && attempts < job.settings.attempts) {
        await commit(job, { attempts, next: Date.now() + backoff(attempts) })
        return countResume(operationOf(job.doc), "automatic")
    }
    await commit(job, { attempts, state: "failed", failure: code, finishedAt: Date.now() }, { bump: true })
    runEnded(operationOf(job.doc), job.doc, "error", code)
}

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
