import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { defaults } from "@/features/ai/campaign-structurer"
import { loadCampaignStructurer } from "@/features/ai/server/campaign-structurer"
import { logger } from "@/lib/logger"
import { mergeProposals } from "../../conclusion/rules"
import { CampaignModel } from "../../models"
import { conclusionItems, conclusions, type ConclusionDoc } from "../../models/conclusion"
import { hold } from "../hold"
import { instance } from "../materials/uploads"
import { claimed, countItems, countResume, runEnded, runStarted } from "../preparation-telemetry"
import { backoff, failureOf, free, LEASE, leased, LostLease, StageError } from "../structure/job"
import { commit, type ConclusionJob } from "./job"
import { notifyConclusion } from "./realtime"
import { propose } from "./stages"
import { wakeConclusion } from "./wake"

/** Worker das sugestões do final (DND-173), no molde do da coerência: fila no Mongo, posse renovada e espera crescente. Concluir, escrever e publicar não passam por aqui. */
const RUNS = 1
let running = 0

export async function sweepConclusion(options: { schedule?: boolean } = {}) {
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
        const next = await conclusions().findOne({ instance: instance(), state: "running" }, { sort: { next: 1 }, projection: { next: 1 } })
        if (next) wakeConclusion(Math.min(30000, Math.max(2000, next.next - Date.now())))
    }
    await Promise.allSettled(jobs)
    if (options.schedule !== false && jobs.length) wakeConclusion()
}

async function claim() {
    const now = Date.now()
    const own = { claim: randomUUID(), until: now + LEASE, updatedAt: now }
    return claimed(await conclusions().findOneAndUpdate({ instance: instance(), state: "running", ...free(now) }, { $set: own }, { sort: { next: 1, startedAt: 1 }, returnDocument: "before" }), own)
}

async function work(doc: ConclusionDoc) {
    await leased(
        () => conclusions().updateOne({ _id: doc._id, claim: doc.claim!, state: "running" }, { $set: { until: Date.now() + LEASE } }),
        async (signal) => {
            const job: ConclusionJob = { doc, claim: doc.claim!, signal, settings: defaults }
            try {
                job.settings = (await loadCampaignStructurer()).settings
                await run(job)
            } catch (error) {
                if (error instanceof LostLease || signal.aborted) return
                await fail(job, error).catch((reason: unknown) => {
                    if (!(reason instanceof LostLease)) logger.error({ module: "campaign-conclusion", campaignId: doc._id, reason: (reason as Error)?.name }, "Não foi possível registrar a falha das sugestões do final.")
                })
            }
        },
    )
    await conclusions().updateOne({ _id: doc._id, claim: doc.claim! }, { $unset: { claim: 1, until: 1 } }).catch(() => undefined)
    await notifyConclusion(doc._id, doc.ownerId)
}

async function run(job: ConclusionJob) {
    const { doc } = job
    await runStarted("story.propose", doc, { round: doc.round, since: doc.startedAt }, (metered) => commit(job, { metered }))
    const { proposals, left } = await propose(job)
    // As sugestões e o fim da rodada valem juntos: uma queda entre os dois não deixa sugestão repetida.
    const added = await mongoose.connection.transaction(async (session) => {
        // Quem arquiva grava na campanha: segurá-la aqui faz um dos dois refazer, mesmo que o arquivamento não tenha visto esta rodada.
        if (!(await hold(CampaignModel, { _id: doc._id, ownerId: doc.ownerId, status: "active" }, session))) throw new StageError("access", true)
        const now = Date.now()
        await commit(job, { state: "ready", left, attempts: 0, finishedAt: now, reviewing: now }, session)
        // Quem escreve à mão agora mesmo mexe no mesmo campo: um dos dois refaz.
        await conclusions().updateOne({ _id: doc._id }, { $inc: { writes: 1 } }, { session })
        const existing = await conclusionItems().find({ campaignId: doc._id }, { session }).toArray()
        const { remove, add } = mergeProposals(existing, proposals)
        if (remove.length) await conclusionItems().deleteMany({ campaignId: doc._id, _id: { $in: remove } }, { session })
        if (add.length)
            await conclusionItems().insertMany(
                add.map((row, order) => ({ ...row, _id: randomUUID(), campaignId: doc._id, origin: "ai" as const, status: "draft" as const, edited: false, order, revision: 1, operation: `ai:${doc.generation}:${order}`, entryId: null, createdAt: now, updatedAt: now })),
                { session },
            )
        return add.length
    })
    countItems("conclusion", "created", added)
    runEnded("story.propose", doc, "ok")
}

/** Repetir só ajuda quando o motivo é passageiro; o que já foi respondido continua guardado. */
async function fail(job: ConclusionJob, error: unknown) {
    const { code, final } = failureOf(error)
    const attempts = ((await conclusions().findOne({ _id: job.doc._id }, { projection: { attempts: 1 } }))?.attempts ?? 0) + 1
    logger.warn({ module: "campaign-conclusion", campaignId: job.doc._id, code, attempts, ...(code === "internal" ? { reason: (error as Error)?.name } : {}) }, "As sugestões do final falharam.")
    if (!final && attempts < job.settings.attempts) {
        await commit(job, { attempts, next: Date.now() + backoff(attempts) })
        return countResume("story.propose", "automatic")
    }
    await commit(job, { attempts, state: "failed", failure: code, finishedAt: Date.now() })
    runEnded("story.propose", job.doc, "error", code)
}
