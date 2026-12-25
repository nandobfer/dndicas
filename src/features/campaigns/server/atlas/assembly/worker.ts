import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { defaults } from "@/features/ai/campaign-structurer"
import { loadCampaignStructurer } from "@/features/ai/server/campaign-structurer"
import { logger } from "@/lib/logger"
import { assemblies, atlasPages, placements, type AssemblyDoc } from "../../../models/atlas-assembly"
import { instance } from "../../materials/uploads"
import { claimed, countResume, runEnded, runStarted } from "../../preparation-telemetry"
import { backoff, failureOf, free, LEASE, leased, LostLease } from "../../structure/job"
import { announceAtlas } from "../realtime"
import { placePlaces } from "./apply"
import { planItinerary } from "./itinerary"
import { commit, progress, type AssemblyJob } from "./job"
import { readPlaces, sortPages } from "./stages"
import { readMaps } from "./vision"
import { wakeAssemblies } from "./wake"

/** Worker da montagem do atlas (DND-155), no molde da preparação de sessões: fila no Mongo, posse renovada e espera crescente. */
const ROUNDS = 2
let running = 0

export async function sweepAssemblies(options: { schedule?: boolean } = {}) {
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
        const next = await assemblies().findOne({ instance: instance(), state: "running" }, { sort: { next: 1 }, projection: { next: 1 } })
        if (next) wakeAssemblies(Math.min(30000, Math.max(2000, next.next - Date.now())))
    }
    await Promise.allSettled(jobs)
    if (options.schedule !== false && jobs.length) wakeAssemblies()
}

async function claim() {
    const now = Date.now()
    const own = { claim: randomUUID(), until: now + LEASE, updatedAt: now }
    return claimed(await assemblies().findOneAndUpdate({ instance: instance(), state: "running", ...free(now) }, { $set: own }, { sort: { next: 1, startedAt: 1 }, returnDocument: "before" }), own)
}

async function work(doc: AssemblyDoc) {
    const owner = { _id: doc._id, claim: doc.claim!, state: "running" as const }
    await leased(
        () => assemblies().updateOne(owner, { $set: { until: Date.now() + LEASE } }),
        async (signal) => {
            const job: AssemblyJob = { doc, claim: doc.claim!, signal, settings: defaults }
            // `next`: a pausa que junta aprovações seguidas não é espera na fila.
            await runStarted("atlas.build", doc, { round: doc.round, since: doc.next }, (metered) => commit(job, { metered }))
            try {
                job.settings = (await loadCampaignStructurer()).settings
                await run(job)
            } catch (error) {
                if (error instanceof LostLease || signal.aborted) return
                await fail(job, error).catch((reason: unknown) => logger.error({ module: "campaign-atlas", campaignId: doc._id, reason: (reason as Error)?.name }, "Não foi possível registrar a falha da montagem do atlas."))
            }
        },
    )
    await assemblies().updateOne({ _id: doc._id, claim: doc.claim! }, { $unset: { claim: 1, until: 1 } }).catch(() => undefined)
    await announceAtlas(doc._id, doc.ownerId, [])
}

/** Cada etapa grava ao terminar: uma falha adiante preserva o que já entrou. */
async function run(job: AssemblyJob) {
    for (;;) {
        await commit(job, {}, { unset: ["again"] })
        // Um pedido durante a volta anterior pode ter mudado o que está autorizado.
        const now = await assemblies().findOne({ _id: job.doc._id }, { projection: { approved: 1, budget: 1 } })
        Object.assign(job.doc, { approved: now?.approved, budget: now?.budget ?? 0 })
        await readPlaces(job)
        await placePlaces(job)
        await sortPages(job)
        await readMaps(job)
        // Os mapas de regiões podem ter dito onde fica quem o texto não situava.
        await placePlaces(job)
        await progress(job, "itinerary", 0, 1)
        await planItinerary(job)
        if (await finish(job)) return
    }
}

async function finish(job: AssemblyJob): Promise<boolean> {
    const { doc, claim } = job
    const now = Date.now()
    const { totals } = doc
    const saved = await assemblies().updateOne(
        { _id: doc._id, claim, generation: doc.generation, state: "running", again: { $ne: true } },
        { $set: { state: "ready", attempts: 0, left: doc.left, totals: { ...totals, runs: totals.runs + 1, ms: totals.ms + now - doc.startedAt }, finishedAt: now, updatedAt: now }, $inc: { revision: 1 } },
    )
    if (saved.matchedCount) {
        runEnded("atlas.build", doc, "ok")
        await measure(doc, now)
    }
    // Algo foi aprovado durante a montagem, ou a posse se perdeu: a próxima volta diz qual dos dois.
    return !!saved.matchedCount
}

/** Só ids e números: nenhum nome ou texto da campanha. */
async function measure(doc: AssemblyDoc, now: number) {
    const own = { campaignId: doc._id }
    const [placed, review, corrected, maps, failed] = await Promise.all([
        placements().countDocuments({ ...own, placed: true }),
        placements().countDocuments({ ...own, "doubts.0": { $exists: true } }),
        placements().countDocuments({ ...own, "corrected.0": { $exists: true } }),
        atlasPages().countDocuments({ ...own, state: "done" }),
        atlasPages().countDocuments({ ...own, state: "failed" }),
    ])
    logger.info({ module: "campaign-atlas", ...own, trigger: doc.trigger, round: doc.round, ms: now - doc.startedAt, placed, review, corrected, maps, failed, left: doc.left }, "Montagem do atlas concluída.")
}

async function fail(job: AssemblyJob, error: unknown) {
    const { doc } = job
    const { code, final } = failureOf(error)
    const attempts = ((await assemblies().findOne({ _id: doc._id }, { projection: { attempts: 1 } }))?.attempts ?? 0) + 1
    logger.warn({ module: "campaign-atlas", campaignId: doc._id, code, attempts, ...(code === "internal" ? { reason: (error as Error)?.name } : {}) }, "Montagem do atlas falhou.")
    if (!final && attempts < job.settings.attempts) {
        await commit(job, { attempts, next: Date.now() + backoff(attempts) })
        return countResume("atlas.build", "automatic")
    }
    const now = Date.now()
    await commit(job, { attempts, state: "failed", failure: code, finishedAt: now, revision: doc.revision + 1, totals: { runs: doc.totals.runs + 1, failures: doc.totals.failures + 1, ms: doc.totals.ms + now - doc.startedAt } })
    runEnded("atlas.build", doc, "error", code)
}
