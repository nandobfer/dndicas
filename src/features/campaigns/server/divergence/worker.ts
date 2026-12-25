import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { defaults } from "@/features/ai/campaign-structurer"
import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { logger } from "@/lib/logger"
import { divergenceReadings, divergenceRuns, type DivergenceReadingDoc, type DivergenceRunDoc } from "../../models/divergences"
import { mayRead } from "../materials/access"
import { instance } from "../materials/uploads"
import { claimed, countItems, countRequest, countResume, measuring, runEnded, runStarted } from "../preparation-telemetry"
import { backoff, failureOf, free, LEASE, leased, LostLease } from "../structure/job"
import { commit, type DivergenceJob } from "./job"
import { notifyDivergences } from "./realtime"
import { holdDivergences } from "./hold"
import { factsHash, loadDivergenceSource, planHash } from "./source"
import { readEffects, readMatches } from "./stages"
import { wakeDivergences } from "./wake"

/**
 * Worker da análise de divergências (DND-133), no molde do de sessões: fila no Mongo, posse renovada e espera crescente. As regras não
 * passam por aqui; sem ele, a comparação só fica sem as leituras da IA.
 */
const RUNS = 1
const PENDING = { $in: ["waiting" as const, "running" as const] }
let running = 0

export async function sweepDivergences(options: { schedule?: boolean } = {}) {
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
        const next = await divergenceRuns().findOne({ instance: instance(), state: PENDING }, { sort: { next: 1 }, projection: { next: 1 } })
        if (next) wakeDivergences(Math.min(30000, Math.max(2000, next.next - Date.now())))
    }
    await Promise.allSettled(jobs)
    if (options.schedule !== false && jobs.length) wakeDivergences()
}

async function claim() {
    const now = Date.now()
    const own = { claim: randomUUID(), until: now + LEASE, updatedAt: now }
    return claimed(await divergenceRuns().findOneAndUpdate({ instance: instance(), state: PENDING, ...free(now) }, { $set: own }, { sort: { next: 1, startedAt: 1 }, returnDocument: "before" }), own)
}

async function work(doc: DivergenceRunDoc) {
    const owner = { _id: doc._id, claim: doc.claim!, state: PENDING }
    await leased(
        () => divergenceRuns().updateOne(owner, { $set: { until: Date.now() + LEASE } }),
        async (signal) => {
            const job: DivergenceJob = { doc, claim: doc.claim!, signal, settings: defaults }
            try {
                job.settings = (await loadCampaignStructurer()).settings
                await run(job)
            } catch (error) {
                if (error instanceof LostLease || signal.aborted) return
                await fail(job, error).catch((reason: unknown) => {
                    if (!(reason instanceof LostLease)) logger.error({ module: "campaign-divergences", campaignId: doc._id, reason: (reason as Error)?.name }, "Não foi possível registrar a falha da análise de divergências.")
                })
            }
        },
    )
    await divergenceRuns().updateOne({ _id: doc._id, claim: doc.claim! }, { $unset: { claim: 1, until: 1 } }).catch(() => undefined)
    await notifyDivergences(doc._id, doc.ownerId)
}

type Reading = DivergenceReadingDoc extends infer T ? (T extends unknown ? Omit<T, "_id" | "campaignId" | "generation" | "createdAt"> : never) : never
/** Troca as leituras de uma etapa de uma vez. O que ficou pronto vale mesmo se a etapa seguinte falhar. */
async function save(job: DivergenceJob, kind: Reading["kind"], rows: Reading[]) {
    const { _id: campaignId, generation } = job.doc
    const docs = rows.map((row) => ({ ...row, _id: [campaignId, kind, row.factId, ...(row.kind === "effect" ? [row.unitId] : [])].join(":"), campaignId, generation, createdAt: Date.now() }) as DivergenceReadingDoc)
    const added = kind === "effect" && measuring() ? await unseen(campaignId, docs) : 0
    await mongoose.connection.transaction(async (session) => {
        await commit(job, {}, { session })
        await holdDivergences(campaignId, session)
        await divergenceReadings().deleteMany({ campaignId, kind }, { session })
        if (docs.length) await divergenceReadings().insertMany(docs, { session })
    })
    countItems("divergence", "new", added)
}
/** Quantos efeitos a leitura anterior não tinha. Só quem tem a posse troca as leituras: se ela se perder, a troca falha e nada é contado. */
async function unseen(campaignId: string, docs: readonly DivergenceReadingDoc[]) {
    const before = await divergenceReadings().find({ campaignId, kind: "effect" }, { projection: { _id: 1 } }).toArray().catch(() => null)
    if (!before) return 0
    const known = new Set(before.map((row) => row._id))
    return docs.filter((row) => !known.has(row._id)).length
}

async function run(job: DivergenceJob) {
    const { doc } = job
    const source = await loadDivergenceSource(doc._id)
    const facts = factsHash(source)
    if (doc.state === "waiting") {
        // Ninguém pediu: sem fato novo, sem agente ou sem acesso, não há análise nem erro para mostrar.
        const needless = doc.facts === facts || !(await mayRead(doc._id, doc.ownerId)) || !(await structurerAvailability(job.settings)).available
        if (needless) return commit(job, { state: doc.facts === undefined ? "idle" : "ready" }, { bump: true })
        await commit(job, { state: "running" })
        // Só agora se sabe que há o que ler: a espera que não dá em nada não é um pedido.
        countRequest("divergence.run", 1, "auto")
    }
    // `next`: esperar os fatos pararem de mudar não é espera na fila.
    await runStarted("divergence.run", doc, { round: doc.round, since: doc.next }, (metered) => commit(job, { metered }))
    await save(job, "match", (await readMatches(job, source)).map((row) => ({ kind: "match" as const, ...row })))
    await save(job, "effect", (await readEffects(job, source)).map((row) => ({ kind: "effect" as const, ...row })))
    await commit(job, { state: "ready", facts, plan: planHash(source), attempts: 0, finishedAt: Date.now() }, { bump: true })
    runEnded("divergence.run", doc, "ok")
}

/** Repetir só ajuda quando o motivo é passageiro; o que já foi respondido continua guardado. */
async function fail(job: DivergenceJob, error: unknown) {
    const { code, final } = failureOf(error)
    const attempts = ((await divergenceRuns().findOne({ _id: job.doc._id }, { projection: { attempts: 1 } }))?.attempts ?? 0) + 1
    logger.warn({ module: "campaign-divergences", campaignId: job.doc._id, code, attempts, ...(code === "internal" ? { reason: (error as Error)?.name } : {}) }, "Análise de divergências falhou.")
    if (!final && attempts < job.settings.attempts) {
        await commit(job, { attempts, next: Date.now() + backoff(attempts) })
        return countResume("divergence.run", "automatic")
    }
    await commit(job, { attempts, state: "failed", failure: code, finishedAt: Date.now() }, { bump: true })
    runEnded("divergence.run", job.doc, "error", code)
}
