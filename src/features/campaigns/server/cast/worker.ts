import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { defaults } from "@/features/ai/campaign-structurer"
import { loadCampaignStructurer } from "@/features/ai/server/campaign-structurer"
import { DomainError } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import type { SheetFailure } from "../../cast/constants"
import { castMembers, type CastMemberDoc } from "../../models/cast"
import { isMaster } from "../materials/access"
import { instance } from "../materials/uploads"
import { claimed, countResume, runEnded, runStarted } from "../preparation-telemetry"
import { backoff, failureOf, free, LEASE, leased, LostLease } from "../structure/job"
import { requestDistribution } from "./distribution/request"
import { runImage } from "./images"
import { commit, type CastJob } from "./job"
import { notifyCast } from "./realtime"
import { CastError, runSheet } from "./sheets"
import { wakeCast } from "./wake"

/**
 * Worker do elenco (DND-135), no molde do de sessões: o participante é o item da fila, com posse renovada e espera crescente. Cada
 * um anda, falha e é retomado sozinho: primeiro a ficha, depois o retrato.
 */
const LANES = 3
let running = 0

export async function sweepCast(options: { schedule?: boolean } = {}) {
    if (mongoose.connection.readyState !== 1) return
    const jobs: Promise<void>[] = []
    while (running < LANES) {
        running++
        const doc = await claim().catch(() => null)
        if (!doc) {
            running--
            break
        }
        jobs.push(work(doc).finally(() => void running--))
    }
    const schedule = async () => {
        if (options.schedule === false) return
        const next = await castMembers().findOne({ instance: instance(), busy: true }, { sort: { next: 1 }, projection: { next: 1 } })
        if (next) wakeCast(Math.min(30000, Math.max(1000, next.next - Date.now())))
    }
    await schedule()
    await Promise.all(jobs)
    if (jobs.length) await schedule()
}

async function claim(): Promise<CastMemberDoc | null> {
    const now = Date.now()
    const own = { claim: randomUUID(), until: now + LEASE }
    const before = await castMembers().findOneAndUpdate({ instance: instance(), busy: true, ...free(now) }, { $set: own }, { sort: { next: 1 }, returnDocument: "before" })
    return claimed(before, own, before?.revision)
}

async function work(doc: CastMemberDoc) {
    const { settings } = await loadCampaignStructurer().catch(() => ({ settings: defaults }))
    const mine = { _id: doc._id, claim: doc.claim! }
    await leased(
        () => castMembers().updateOne({ ...mine, busy: true }, { $set: { until: Date.now() + LEASE } }),
        async (signal) => {
            const job: CastJob = { doc, claim: doc.claim!, signal, settings }
            try {
                await run(job)
            } catch (error) {
                if (error instanceof LostLease || signal.aborted) return
                await fail(job, error).catch(() => undefined)
            }
        },
    )
    await castMembers().updateOne(mine, { $unset: { claim: 1, until: 1 } }).catch(() => undefined)
    await notifyCast(doc.campaignId, doc.ownerId)
}

const pending = (state: string) => state === "queued" || state === "running"
async function run(job: CastJob) {
    if (!(await isMaster(job.doc.campaignId, job.doc.ownerId, { status: "active" }))) return stop(job, "access")
    // `revision` só muda de novo quando este preparo termina.
    await runStarted("cast.run", job.doc, { round: job.doc.revision, since: job.doc.next }, (metered) => commit(job, { metered }))
    const picturing = pending(job.doc.image.state)
    if (pending(job.doc.sheet.state)) {
        await runSheet(job)
        await commit(job, { attempts: 0 })
    }
    if (pending(job.doc.image.state) && !(await runImage(job))) return
    await commit(job, { busy: false, attempts: 0 }, { bump: true })
    const { image } = job.doc
    const unpictured = picturing && image.state === "failed"
    runEnded("cast.run", job.doc, unpictured ? "partial" : "ok", unpictured ? image.failure : null)
    await requestDistribution(job.doc.campaignId, job.doc.ownerId, job.doc.sessionId)
}

async function stop(job: CastJob, code: SheetFailure) {
    const { sheet, image, fix } = job.doc
    // A ficha que se tentava acertar continua como estava: o conflito é que volta para o mestre.
    const fixing = sheet.task === "fix" && pending(sheet.state)
    await commit(
        job,
        {
            busy: false,
            sheet: fixing ? { ...sheet, state: "ready", task: null, failure: null } : pending(sheet.state) ? { ...sheet, state: "failed", failure: code } : sheet,
            // O retrato espera a ficha: sem ela, volta ao que era.
            image: pending(image.state) ? { ...image, state: "idle", failure: null } : image,
            ...(fixing ? { fix: { ...fix, allowed: true, tried: true } } : {}),
        },
        { bump: true },
    )
    runEnded("cast.run", job.doc, "error", code)
}

/** Repetir só ajuda quando o motivo é passageiro; as fichas já criadas e as respostas pagas continuam valendo. */
async function fail(job: CastJob, error: unknown) {
    const { campaignId, _id } = job.doc
    const access = error instanceof DomainError && error.status !== 409
    const { code, final } = error instanceof CastError ? { code: error.code, final: true } : access ? { code: "access" as const, final: true } : failureOf(error)
    const attempts = ((await castMembers().findOne({ _id }, { projection: { attempts: 1 } }))?.attempts ?? 0) + 1
    logger.warn({ module: "campaign-cast", campaignId, memberId: _id, code, attempts, ...(code === "internal" ? { reason: (error as Error)?.name } : {}) }, "Preparo de participante falhou.")
    if (!final && attempts < job.settings.attempts) {
        await commit(job, { attempts, next: Date.now() + backoff(attempts) })
        return countResume("cast.run", "automatic")
    }
    await commit(job, { attempts })
    await stop(job, code)
}
