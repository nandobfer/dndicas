import { randomUUID } from "node:crypto"
import mongoose, { type mongo } from "mongoose"
import { defaults } from "@/features/ai/campaign-structurer"
import { loadCampaignStructurer } from "@/features/ai/server/campaign-structurer"
import { DomainError } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { pregenBatches, pregenDrafts, type PregenBatchDoc, type PregenDraftDoc, type Queued } from "../../models/pregen-drafts"
import { PREGEN_NEEDS, PREGEN_PARTS, type PregenFailure, type PregenPart } from "../../pregens/constants"
import type { PregenPartState } from "../../pregens/types"
import { isMaster } from "../materials/access"
import { instance } from "../materials/uploads"
import { claimed, countRequest, countResume, runEnded, runStarted } from "../preparation-telemetry"
import { backoff, failureOf, free, LEASE, leased, LostLease } from "../structure/job"
import { runPortrait } from "./images"
import { advance, commit, type BatchJob, type DraftJob } from "./job"
import { notifyPregenDrafts } from "./realtime"
import { PregenError, runConcept, runGuide, runSheet, runStory } from "./stages"
import { wakePregens } from "./wake"

/**
 * Worker dos personagens preparados (DND-170), no molde do elenco. O lote decide o grupo; depois, cada personagem anda, falha e é
 * retomado sozinho, e uma parte que falha não apaga nem segura as que não dependem dela.
 */
const LANES = 3
let running = 0

export async function sweepPregens(options: { schedule?: boolean } = {}) {
    if (mongoose.connection.readyState !== 1) return
    const jobs: Promise<void>[] = []
    while (running < LANES) {
        running++
        const work = await claimNext().catch(() => null)
        if (!work) {
            running--
            break
        }
        jobs.push(work().finally(() => void running--))
    }
    const schedule = async () => {
        if (options.schedule === false) return
        const waiting = { instance: instance(), busy: true }
        const first = { sort: { next: 1 }, projection: { next: 1 } } as const
        const [batch, draft] = await Promise.all([pregenBatches().findOne(waiting, first), pregenDrafts().findOne(waiting, first)])
        const next = Math.min(batch?.next ?? Infinity, draft?.next ?? Infinity)
        if (next !== Infinity) wakePregens(Math.min(30000, Math.max(1000, next - Date.now())))
    }
    await schedule()
    await Promise.all(jobs)
    if (jobs.length) await schedule()
}

async function claim<D extends Queued>(rows: mongo.Collection<D>) {
    const now = Date.now()
    const own = { claim: randomUUID(), until: now + LEASE }
    const before = (await rows.findOneAndUpdate({ instance: instance(), busy: true, ...free(now) } as unknown as mongo.Filter<D>, { $set: own } as unknown as mongo.UpdateFilter<D>, { sort: { next: 1 }, returnDocument: "before" })) as D | null
    return claimed(before, own, before?.revision) as (D & typeof own) | null
}
async function claimNext(): Promise<(() => Promise<void>) | null> {
    const batch = await claim(pregenBatches())
    if (batch) return () => work(batch, pregenBatches, runBatch, failBatch)
    const draft = await claim(pregenDrafts())
    return draft && (() => work(draft, pregenDrafts, runDraft, failDraft))
}

async function work<D extends PregenBatchDoc | PregenDraftDoc, J extends BatchJob | DraftJob>(doc: D, rows: () => mongo.Collection<D>, run: (job: J) => Promise<void>, fail: (job: J, error: unknown) => Promise<void>) {
    const { settings } = await loadCampaignStructurer().catch(() => ({ settings: defaults }))
    const mine = { _id: doc._id, claim: doc.claim! } as unknown as mongo.Filter<D>
    await leased(
        () => rows().updateOne({ ...mine, busy: true }, { $set: { until: Date.now() + LEASE } } as unknown as mongo.UpdateFilter<D>),
        async (signal) => {
            const job = { doc, rows, claim: doc.claim!, signal, settings } as unknown as J
            try {
                await run(job)
            } catch (error) {
                if (error instanceof LostLease || signal.aborted) return
                await fail(job, error).catch(() => undefined)
            }
        },
    )
    await rows().updateOne(mine, { $unset: { claim: 1, until: 1 } } as unknown as mongo.UpdateFilter<D>).catch(() => undefined)
    await notifyPregenDrafts(doc.campaignId, doc.ownerId)
}

/** O motivo da falha e se outra tentativa pode resolver. */
function reasonOf(error: unknown): { code: PregenFailure; problems: string[]; final: boolean } {
    if (error instanceof PregenError) return { code: error.code, problems: error.problems, final: true }
    if (error instanceof DomainError && error.status !== 409) return { code: "access", problems: [], final: true }
    const { code, final } = failureOf(error)
    return { code, problems: [], final }
}
const note = (doc: Queued, code: string, attempts: number, error: unknown) =>
    logger.warn({ module: "campaign-pregens", campaignId: doc.campaignId, id: doc._id, code, attempts, ...(code === "internal" ? { reason: (error as Error)?.name } : {}) }, "Criação de personagem preparado falhou.")

/* ------------------------------------------------------------------ lote */

async function runBatch(job: BatchJob) {
    const { doc } = job
    if (!(await isMaster(doc.campaignId, doc.ownerId, { status: "active" }))) throw new PregenError("access")
    await runStarted("pregen.compose", doc, { round: doc.revision, since: doc.next }, (metered) => commit(job, { metered }))
    const created = await runConcept(job)
    runEnded("pregen.compose", doc, "ok")
    countRequest("pregen.generate", created, created > 1 ? "batch" : "one")
    wakePregens()
}
async function failBatch(job: BatchJob, error: unknown) {
    const { code, final } = reasonOf(error)
    const attempts = job.doc.attempts + 1
    note(job.doc, code, attempts, error)
    if (!final && attempts < job.settings.attempts) {
        await commit(job, { attempts, next: Date.now() + backoff(attempts) })
        return countResume("pregen.compose", "automatic")
    }
    await commit(job, { busy: false, attempts: 0, state: "failed", failure: code }, { bump: true })
    runEnded("pregen.compose", job.doc, "error", code)
}

/* ------------------------------------------------------------------ personagem */

const RUN: Record<PregenPart, (job: DraftJob) => Promise<boolean | void>> = { sheet: runSheet, story: runStory, guide: runGuide, portrait: runPortrait }
const settled = (state: PregenPartState["state"]) => state === "ready" || state === "skipped"
/** A próxima parte que já pode andar. A que espera por outra com falha continua esperando. */
function nextPart({ parts }: PregenDraftDoc): PregenPart | undefined {
    return PREGEN_PARTS.find((part) => {
        const { state } = parts[part]
        const need = PREGEN_NEEDS[part]
        if (state !== "waiting" && state !== "queued" && state !== "running") return false
        return !need || parts[need].state === "ready"
    })
}
const put = (job: DraftJob, part: PregenPart, change: Partial<PregenPartState>) => ({ parts: { ...job.doc.parts, [part]: { ...job.doc.parts[part], ...change } } })

async function runDraft(job: DraftJob) {
    const { doc } = job
    await runStarted("pregen.generate", doc, { round: doc.revision, since: doc.next }, (metered) => commit(job, { metered }))
    for (let part = nextPart(doc); part; part = nextPart(doc)) {
        if (doc.parts[part].state !== "running") await advance(job, put(job, part, { state: "running", failure: null, problems: undefined }))
        try {
            if (!(await isMaster(doc.campaignId, doc.ownerId, { status: "active" }))) throw new PregenError("access")
            if (!doc.context) await loadContext(job)
            // O retrato ainda está no provedor: a próxima passada pergunta de novo.
            if ((await RUN[part](job)) === false) return
            await advance(job, { attempts: 0 })
        } catch (error) {
            if (error instanceof LostLease || job.signal.aborted) throw error
            if (!(await failPart(job, part, error))) return
        }
    }
    const { sheet } = doc.parts
    const broken = PREGEN_PARTS.map((part) => doc.parts[part]).find((row) => !settled(row.state) && row.failure)
    await commit(job, { busy: false, attempts: 0 }, { bump: true })
    runEnded("pregen.generate", doc, sheet.state !== "ready" ? "error" : broken ? "partial" : "ok", broken?.failure)
}
/** Contexto do lote. O de um personagem refeito é lido de novo no pedido. */
async function loadContext(job: DraftJob) {
    const batch = await pregenBatches().findOne({ _id: job.doc.batchId }, { projection: { context: 1 } })
    const context = batch?.context ?? (await (await import("./context")).readContext(job.doc.campaignId))
    await commit(job, { context })
}

/** `true`: a parte parou com o motivo, e as outras seguem. `false`: outra tentativa foi marcada. */
async function failPart(job: DraftJob, part: PregenPart, error: unknown): Promise<boolean> {
    const { code, problems, final } = reasonOf(error)
    const attempts = job.doc.attempts + 1
    note(job.doc, code, attempts, error)
    if (!final && attempts < job.settings.attempts) {
        await commit(job, { attempts, next: Date.now() + backoff(attempts) })
        countResume("pregen.generate", "automatic")
        return false
    }
    await advance(job, { attempts: 0, ...put(job, part, { state: "failed", failure: code, problems: problems.length ? problems.slice(0, 12) : undefined, at: Date.now() }) })
    return true
}
/** Só chega aqui o que falhou fora de uma parte: a passada seguinte retoma de onde parou. */
async function failDraft(job: DraftJob, error: unknown) {
    const attempts = job.doc.attempts + 1
    note(job.doc, "internal", attempts, error)
    await commit(job, { attempts, next: Date.now() + backoff(attempts) })
}
