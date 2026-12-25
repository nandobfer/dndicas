import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { defaults } from "@/features/ai/campaign-structurer"
import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { logger } from "@/lib/logger"
import { arcReadings, arcRuns, type ArcReadingDoc, type ArcRunDoc } from "../../models/arcs"
import { mayRead } from "../materials/access"
import { instance } from "../materials/uploads"
import { claimed, countRequest, countResume, runEnded, runStarted } from "../preparation-telemetry"
import { backoff, failureOf, free, LEASE, leased, LostLease } from "../structure/job"
import { commit, type ArcJob } from "./job"
import { notifyArcs } from "./realtime"
import { hasReading, loadStory, readingHash } from "./source"
import { loadFacts, readIdeas, readTimes, readTriggers } from "./stages"
import { wakeArcs } from "./wake"

/**
 * Worker da leitura de arcos (DND-141), no molde do das divergências: fila no Mongo, posse renovada e espera crescente. As contas não
 * passam por aqui; sem ele, o tempo e os relógios continuam funcionando à mão.
 */
const RUNS = 1
const PENDING = { $in: ["waiting" as const, "running" as const] }
let running = 0

export async function sweepArcs(options: { schedule?: boolean } = {}) {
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
        const next = await arcRuns().findOne({ instance: instance(), state: PENDING }, { sort: { next: 1 }, projection: { next: 1 } })
        if (next) wakeArcs(Math.min(30000, Math.max(2000, next.next - Date.now())))
    }
    await Promise.allSettled(jobs)
    if (options.schedule !== false && jobs.length) wakeArcs()
}

async function claim() {
    const now = Date.now()
    const own = { claim: randomUUID(), until: now + LEASE, updatedAt: now }
    return claimed(await arcRuns().findOneAndUpdate({ instance: instance(), state: PENDING, ...free(now) }, { $set: own }, { sort: { next: 1, startedAt: 1 }, returnDocument: "before" }), own)
}

async function work(doc: ArcRunDoc) {
    const owner = { _id: doc._id, claim: doc.claim!, state: PENDING }
    await leased(
        () => arcRuns().updateOne(owner, { $set: { until: Date.now() + LEASE } }),
        async (signal) => {
            const job: ArcJob = { doc, claim: doc.claim!, signal, settings: defaults }
            try {
                job.settings = (await loadCampaignStructurer()).settings
                await run(job)
            } catch (error) {
                if (error instanceof LostLease || signal.aborted) return
                await fail(job, error).catch((reason: unknown) => {
                    if (!(reason instanceof LostLease)) logger.error({ module: "campaign-arcs", campaignId: doc._id, reason: (reason as Error)?.name }, "Não foi possível registrar a falha da leitura dos arcos.")
                })
            }
        },
    )
    await arcRuns().updateOne({ _id: doc._id, claim: doc.claim! }, { $unset: { claim: 1, until: 1 } }).catch(() => undefined)
    await notifyArcs(doc._id, doc.ownerId)
}

/** Grava as leituras de uma etapa de uma vez. O que ficou pronto vale mesmo se a etapa seguinte falhar. */
async function save(job: ArcJob, rows: ArcReadingDoc[], drop?: Record<string, unknown>) {
    if (!rows.length) return
    await mongoose.connection.transaction(async (session) => {
        await commit(job, {}, { session })
        if (drop) await arcReadings().deleteMany({ campaignId: job.doc._id, ...drop }, { session })
        await arcReadings().bulkWrite(rows.map((row) => ({ replaceOne: { filter: { _id: row._id }, replacement: row, upsert: true } })) as never, { session })
    })
}

async function run(job: ArcJob) {
    const { doc } = job
    const story = await loadStory(doc._id)
    const facts = readingHash(story)
    if (doc.state === "waiting") {
        // Ninguém pediu: sem nada novo, sem agente ou sem acesso, não há leitura nem erro para mostrar.
        const needless = doc.facts === facts || !hasReading(story) || !(await mayRead(doc._id, doc.ownerId)) || !(await structurerAvailability(job.settings)).available
        if (needless) return commit(job, { state: doc.facts === undefined ? "idle" : "ready", read: false }, { bump: true })
        await commit(job, { state: "running" })
        // Só agora se sabe que há o que ler: a espera que não dá em nada não é um pedido.
        countRequest("arcs.run", 1, "auto")
    }
    // `next`: esperar os fatos pararem de mudar não é espera na fila.
    await runStarted("arcs.run", doc, { round: doc.round, since: doc.next }, (metered) => commit(job, { metered }))
    const happened = await loadFacts(doc._id)
    let open = false
    if (doc.read) {
        for await (const rows of readTimes(job, story, happened)) await save(job, rows)
        const { hits, seen, rewritten, open: doubtful } = await readTriggers(job, story, happened)
        open = doubtful
        // Um fato reescrito é lido de novo: o que se achou no texto antigo sai junto.
        await save(job, [...hits, ...seen], { kind: "trigger", factId: { $in: rewritten } })
    }
    const ideas = doc.ideas && (await readIdeas(job, story, happened, doc.ideas))
    if (ideas) await save(job, [ideas])
    // Com algo em aberto, a leitura não se diz atualizada: a tela avisa, e a próxima lê de novo.
    await commit(job, { state: "ready", read: false, ideas: null, ...(doc.read ? { facts: open ? `${facts}:open` : facts } : {}), attempts: 0, finishedAt: Date.now() }, { bump: true })
    runEnded("arcs.run", doc, "ok")
}

/** Repetir só ajuda quando o motivo é passageiro; o que já foi respondido continua guardado. */
async function fail(job: ArcJob, error: unknown) {
    const { code, final } = failureOf(error)
    const attempts = ((await arcRuns().findOne({ _id: job.doc._id }, { projection: { attempts: 1 } }))?.attempts ?? 0) + 1
    logger.warn({ module: "campaign-arcs", campaignId: job.doc._id, code, attempts, ...(code === "internal" ? { reason: (error as Error)?.name } : {}) }, "Leitura dos arcos falhou.")
    if (!final && attempts < job.settings.attempts) {
        await commit(job, { attempts, next: Date.now() + backoff(attempts) })
        return countResume("arcs.run", "automatic")
    }
    await commit(job, { attempts, state: "failed", failure: code, finishedAt: Date.now() }, { bump: true })
    runEnded("arcs.run", job.doc, "error", code)
}
