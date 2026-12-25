import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import type { MaterialReaderSettings } from "@/features/ai/material-reader"
import { loadMaterialReader } from "@/features/ai/server/material-reader"
import { logger } from "@/lib/logger"
import { ACTIVE_VERSIONS, FINAL_FAILURES } from "../../materials/constants"
import { versions, type VersionDoc, type VersionPhase } from "../../models/materials"
import { claimed, countItems, countResume, materialEnded, runStarted } from "../preparation-telemetry"
import { readWithAi } from "./ai"
import { workspace } from "./files"
import { finishVersion } from "./finish"
import { commit, LEASE, LostLease, type Job } from "./job"
import { openVersion } from "./open"
import { receiveArchive, receiveLink } from "./receive"
import { ReaderError } from "./readers/types"
import { notifyMaterials } from "./realtime"
import { instance } from "./uploads"
import { wakeMaterials } from "./wake"

/**
 * Worker dos materiais (DND-127), no molde da análise: fila no Mongo, posse de 60 s renovada a cada 15 s e espera crescente.
 * A posse é da versão; a unidade de retomada é a parte. Duas filas: a leitura local (um leitor por processo, por causa da
 * memória) e a que chama a IA, para que um digitalizado longo não segure os outros arquivos.
 */
const RENEW = 15000
const ATTEMPTS = 3
/** Uma versão longa cede a vez depois disto; a próxima passada continua dali. */
const SLICE = 10 * 60000
const LANES: { phases: VersionPhase[]; max: number }[] = [
    { phases: ["receive", "open"], max: 1 },
    { phases: ["finish", "ai"], max: 2 },
]
const running = LANES.map(() => 0)
const backoff = (attempts: number) => Math.min(60000, 2000 * 2 ** Math.max(0, attempts))

export async function sweepMaterials(options: { schedule?: boolean } = {}) {
    if (mongoose.connection.readyState !== 1) return
    const { settings } = await loadMaterialReader()
    const jobs = await Promise.all(LANES.map((lane, i) => take(lane, i, settings)))
    if (options.schedule !== false) {
        const [next] = await versions().find({ instance: instance(), state: { $in: ACTIVE_VERSIONS } }).sort({ next: 1 }).limit(1).project<{ next: number }>({ next: 1 }).toArray()
        if (next) wakeMaterials(Math.min(30000, Math.max(2000, next.next - Date.now())))
    }
    await Promise.allSettled(jobs.flat())
    // A fase seguinte da mesma versão, ou o próximo arquivo, sem esperar o relógio.
    if (options.schedule !== false && jobs.flat().length) wakeMaterials()
}

async function take({ phases, max }: (typeof LANES)[number], lane: number, settings: MaterialReaderSettings) {
    const jobs: Promise<void>[] = []
    while (running[lane]! < max) {
        running[lane]!++
        const version = await claim(phases).catch(() => null)
        if (!version) {
            running[lane]!--
            break
        }
        jobs.push(work(version, settings).finally(() => void running[lane]!--))
    }
    return jobs
}

async function claim(phases: VersionPhase[]): Promise<VersionDoc | null> {
    const now = Date.now()
    const set = { claim: randomUUID(), until: now + LEASE, state: "reading" as const, updatedAt: now }
    const before = await versions().findOneAndUpdate(
        { instance: instance(), state: { $in: ACTIVE_VERSIONS }, phase: { $in: phases }, next: { $lte: now }, $or: [{ until: { $exists: false } }, { until: { $lte: now } }] },
        { $set: set },
        // `finish` antes de `ai`: um texto pronto não espera o digitalizado do lado.
        { sort: { phase: -1, next: 1, createdAt: 1 }, returnDocument: "before" },
    )
    return claimed<VersionDoc, typeof set>(before, set, before?._id)
}

async function work(version: VersionDoc, settings: MaterialReaderSettings) {
    const owner = { _id: version._id, claim: version.claim! }
    const lease = new AbortController()
    const renew = setInterval(
        () =>
            void versions()
                .updateOne(owner, { $set: { until: Date.now() + LEASE } })
                .then((result) => {
                    if (!result.matchedCount) lease.abort()
                })
                .catch(() => {}),
        RENEW,
    )
    renew.unref?.()
    let space: Awaited<ReturnType<typeof workspace>> | undefined
    const job: Job = { version, claim: version.claim!, signal: lease.signal, dir: "", settings, slice: Date.now() + SLICE }
    try {
        await runStarted("material.import", version, { round: version._id }, (metered) => versions().updateOne(owner, { $set: { metered } }))
        await notifyMaterials(version.campaignId, version.createdBy)
        space = await workspace()
        job.dir = space.dir
        if (version.phase === "receive") await (version.kind === "archive" ? receiveArchive(job) : receiveLink(job))
        else if (version.phase === "open") await openVersion(job)
        else if (version.phase === "ai") await readWithAi(job)
        else await finishVersion(job)
    } catch (error) {
        if (!(error instanceof LostLease) && !lease.signal.aborted) await fail(job, error).catch(() => undefined)
    } finally {
        clearInterval(renew)
        await space?.dispose().catch(() => {})
        await versions().updateOne(owner, { $unset: { claim: 1, until: 1 } }).catch(() => undefined)
        await notifyMaterials(version.campaignId, version.createdBy)
    }
}

/** Falha do arquivo inteiro. Repetir só ajuda quando o motivo é passageiro. */
async function fail(job: Job, error: unknown) {
    const code = error instanceof ReaderError ? error.code : "internal"
    const attempts = job.version.attempts + 1
    logger.warn({ module: "campaign-materials", version: job.version._id, phase: job.version.phase, code, attempts, ...(code === "internal" ? { reason: (error as Error)?.name } : {}) }, "Leitura do material falhou.")
    if (attempts < ATTEMPTS && !FINAL_FAILURES.includes(code)) {
        await commit(job, { attempts, next: Date.now() + backoff(attempts) })
        return countResume("material.import", "automatic")
    }
    // O que já foi lido continua valendo.
    const kept = job.version.counts.done > 0
    const { metered } = job.version
    await commit(job, { attempts, state: kept ? "partial" : "failed", failure: code, readAt: Date.now() }, undefined, ["metered"])
    materialEnded(job.version.kind, { metered }, kept ? "partial" : "error", code)
    if (code === "duplicate") countItems("materials", "deduplicated", 1)
}
