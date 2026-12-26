import { randomUUID } from "node:crypto"
import mongoose, { type ClientSession } from "mongoose"
import { logger } from "@/lib/logger"
import { COPY_LIMITS as L, FINAL_COPY_FAILURES } from "../../adventures/constants"
import { copies, copyOrigins, copyPieces, type CopyDoc } from "../../models/adventures"
import { CampaignPlans } from "../../models/plan"
import { instance } from "../materials/uploads"
import { claimed, countItems, countResume, measuring, replayEnded, runEnded, runStarted } from "../preparation-telemetry"
import { changed } from "../realtime"
import { backoff, free, leased, LostLease } from "../structure/job"
import { mayCopy } from "./access"
import { dropFiles, dropReading, filesStage, heavyStage } from "./files"
import { finishStage } from "./finish"
import { commit, CopyError, type CopyJob } from "./job"
import { auditCopy, notifyCopy } from "./notify"
import { readStage } from "./prepare"
import { wakeCopies } from "./wake"

/** Fila das cópias de preparação (DND-146). Cada etapa é gravada ao terminar: uma parada no meio continua dela, e não do começo. */
const REST = 60_000
/** Quanto uma cópia que falhou guarda do que já fez, à espera de "Tentar de novo". Depois disto ela ainda pode ser retomada, do começo. */
const KEEP = 24 * 3600_000
/** Só para a coleta: a cópia não tem número de rodada, e tentar de novo apaga o início gravado. */
const ROUND = 1
const STAGES = { read: readStage, files: filesStage, heavy: heavyStage, finish: finishStage }
let busy = false

const due = (now: number) => ({ instance: instance(), $and: [{ $or: [{ state: "running" as const }, { dirty: true }] }, free(now)] })

export async function sweepCopies(options: { schedule?: boolean } = {}) {
    if (busy || mongoose.connection.readyState !== 1) return
    busy = true
    try {
        for (let copy = await claim(); copy; copy = await claim()) await (copy.state === "running" ? work(copy) : clean(copy))
    } catch (error) {
        logger.warn({ module: "campaign-copies", reason: (error as Error)?.name }, "Cópia de preparação pendente.")
    } finally {
        busy = false
    }
    if (options.schedule === false) return
    const next = await copies().findOne({ instance: instance(), $or: [{ state: "running" }, { dirty: true }] }, { sort: { next: 1 }, projection: { next: 1, until: 1 } })
    if (next) wakeCopies(Math.min(REST, Math.max(1000, Math.max(next.next, next.until ?? 0) - Date.now())))
}
async function claim() {
    const now = Date.now()
    const own = { claim: randomUUID(), until: now + L.leaseMs }
    return claimed(await copies().findOneAndUpdate(due(now), { $set: own }, { sort: { next: 1 }, returnDocument: "before" }), own, ROUND)
}
const release = (copy: CopyDoc) => copies().updateOne({ _id: copy._id, claim: copy.claim! }, { $unset: { claim: 1, until: 1 } }).catch(() => undefined)

async function work(copy: CopyDoc) {
    await leased(
        // Parada pelo mestre, a cópia continua com esta passada até o arquivo em trânsito chegar: só então a limpeza pode começar.
        async () => {
            const held = await copies().findOneAndUpdate({ _id: copy._id, claim: copy.claim! }, { $set: { until: Date.now() + L.leaseMs } }, { projection: { state: 1 } })
            return { matchedCount: held?.state === "running" ? 1 : 0 }
        },
        async (signal) => {
            const job: CopyJob = { copy, signal }
            // Na primeira passada, `next` ainda é a hora do pedido.
            await runStarted("adventure.run", copy, { round: ROUND, since: copy.next }, (metered) => copies().updateOne({ _id: copy._id, claim: copy.claim!, state: "running" }, { $set: { metered } }))
            try {
                while (copy.state === "running") {
                    if (!(await mayCopy(copy))) throw new CopyError("access")
                    await STAGES[copy.stage](job)
                    if (copy.state === "running") await notifyCopy(copy._id, copy.ownerId, true)
                }
            } catch (error) {
                if (!(error instanceof LostLease) && !signal.aborted) await failed(job, error).catch(() => undefined)
            }
        },
    )
    if (copy.state === "ready") {
        runEnded("adventure.run", copy, "ok")
        countItems("adventure", "created", Object.values(copy.counts).reduce((sum, amount) => sum + amount, 0))
    }
    await release(copy)
    if (copy.state === "ready") await announce(copy)
    await notifyCopy(copy._id, copy.ownerId)
}

async function failed(job: CopyJob, error: unknown) {
    const { copy } = job
    const code = error instanceof CopyError ? error.code : "internal"
    const attempts = copy.attempts + 1
    logger.warn({ module: "campaign-copies", copyId: copy._id, stage: copy.stage, attempts, code, reason: (error as Error)?.name }, "Uma etapa da cópia de preparação falhou.")
    const final = FINAL_COPY_FAILURES.includes(code)
    if (!final && code !== "changed" && attempts < L.attempts) {
        await commit(job, { attempts, next: Date.now() + backoff(attempts) })
        return countResume("adventure.run", "automatic")
    }
    await commit(job, { state: "failed", failure: code, ...(error instanceof CopyError && error.detail ? { detail: error.detail } : {}), attempts, dirty: true, next: Date.now() + (final && code !== "missing" && !copy.request.replay ? 0 : KEEP) })
    // Aqui, "limit" é a escolha que não cabe no destino, e não o limite do provedor.
    runEnded("adventure.run", copy, "error", code === "limit" ? "size" : code)
    await auditCopy(copy.ownerId, copy._id, "ATUALIZAR", { state: "failed", stage: copy.stage, code })
}

async function announce(copy: CopyDoc) {
    const { target, version } = copy.request
    await auditCopy(copy.ownerId, copy._id, "ATUALIZAR", { state: "ready", sourceId: copy.sourceId, targetId: copy.targetId, target: target.kind, version, counts: copy.counts, bytes: copy.bytes, ...(copy.absent?.length ? { without: copy.absent.length } : {}) })
    await changed(copy.targetId, copy.ownerId, target.kind === "existing" ? "ATUALIZAR" : "CRIAR", { copyId: copy._id }).catch(() => undefined)
    if (target.kind === "existing") {
        const { notifyPlan } = await import("../plan/realtime")
        const { notifyJournal } = await import("../journal/realtime")
        const { notifyMaterials } = await import("../materials/realtime")
        const { notifyPreps } = await import("../session-prep/realtime")
        const { notifyPregens } = await import("../preparation")
        await Promise.all([notifyPreps(copy.targetId, copy.ownerId), notifyPregens(copy.targetId, copy.ownerId, "owner"), notifyPlan(copy.targetId, copy.ownerId), notifyJournal(copy.targetId, copy.ownerId, { kind: "owner" }), notifyMaterials(copy.targetId, copy.ownerId)])
    }
}

/**
 * O desfecho de "Jogar novamente" (DND-179), uma vez por operação: concluída ou descartada. A que falhou ainda pode ser retomada, mesmo depois
 * de vencer o prazo e perder o que já tinha copiado: a falha dela está em `adventure.run`. Toda cópia passa pela limpeza, então a conta fica aqui.
 */
async function settleReplay({ _id, request, state, failure, outcome, replay, absent, lost, createdAt, finishedAt }: CopyDoc) {
    if (!request.replay || outcome || state === "failed" || !measuring()) return
    try {
        if (!(await copies().updateOne({ _id, outcome: { $exists: false } }, { $set: { outcome: true } })).modifiedCount) return
        if (state === "ready") replayEnded(absent?.length || lost ? "partial" : "ok", { seconds: ((finishedAt ?? Date.now()) - createdAt) / 1000, ...replay })
        else if (failure) replayEnded("error", { code: failure === "limit" ? "size" : failure })
        else replayEnded("cancelled")
    } catch {
        // Sem a coleta, a cópia segue igual.
    }
}

/** Apaga o que a cópia separou e, se ela não concluiu, tudo o que já tinha gravado no destino. Só mexe no que é desta cópia. */
async function clean(copy: CopyDoc) {
    const { _id: copyId, targetId, request } = copy
    const mine = { _id: copyId, claim: copy.claim! }
    await settleReplay(copy)
    /** Grava a posse na transação que apaga: quem volta depois de outro retomar a cópia não tira nada do que ele concluiu. */
    const hold = async (session: ClientSession) => {
        if (!(await copies().updateOne(mine, { $set: { until: Date.now() + L.leaseMs } }, { session })).matchedCount) throw new LostLease()
    }
    try {
        await leased(
            () => copies().updateOne(mine, { $set: { until: Date.now() + L.leaseMs } }),
            async (signal) => {
                let pending = 0
                if (copy.state !== "ready") {
                    // Antes de apagar, a cópia deixa de contar com estes arquivos: retomada, ela os copia para outras chaves. O armazenamento não
                    // entra na transação, e uma exclusão que chegasse atrasada apagaria o que já foi publicado.
                    const files = await mongoose.connection.transaction(async (session) => {
                        await hold(session)
                        await copies().updateOne(mine, { $inc: { fileRound: 1 }, ...(copy.state === "failed" ? { $set: { stage: "read" as const } } : {}) }, { session })
                        await copyPieces().updateMany({ copyId, type: "file" }, { $set: { done: false, dropped: true } as object }, { session })
                        return (await copyPieces().find({ copyId, type: "file" }, { session }).toArray()).flatMap((row) => (row.type === "file" ? [row.to] : []))
                    })
                    pending = await dropFiles(files)
                    const versions: string[] = []
                    let batch: { collection: string; id: unknown }[] = []
                    const flush = async () => {
                        if (!batch.length) return
                        await mongoose.connection.transaction(async (session) => {
                            await hold(session)
                            for (const name of new Set(batch.map((row) => row.collection))) await mongoose.connection.collection(name).deleteMany({ campaignId: targetId, _id: { $in: batch.filter((row) => row.collection === name).map((row) => row.id as never) } }, { session })
                        })
                        batch = []
                    }
                    for await (const piece of copyPieces().find({ copyId, type: "doc" }, { projection: { type: 1, collection: 1, "doc._id": 1 } })) {
                        if (signal.aborted) throw new LostLease()
                        if (piece.type !== "doc") continue
                        if (piece.collection === "campaign_material_versions") versions.push(String(piece.doc._id))
                        // Numa campanha que já existia, os documentos só entram na transação que conclui: não há o que tirar.
                        if (request.target.kind !== "existing") batch.push({ collection: piece.collection, id: piece.doc._id })
                        if (batch.length >= L.batch) await flush()
                    }
                    await flush()
                    await dropReading(targetId, versions, hold)
                    if (request.target.kind !== "existing")
                        await mongoose.connection.transaction(async (session) => {
                            await hold(session)
                            await CampaignPlans.deleteOne({ campaignId: targetId }, { session })
                            await copyOrigins().deleteMany({ campaignId: targetId, copyId }, { session })
                        })
                }
                if (signal.aborted) return
                // O armazenamento falhou em apagar algo: a lista fica para a próxima passada.
                const attempts = copy.attempts + 1
                if (pending && attempts < L.attempts * 2) return void (await copies().updateOne(mine, { $set: { attempts, next: Date.now() + backoff(attempts) } }))
                await mongoose.connection.transaction(async (session) => {
                    await hold(session)
                    await copyPieces().deleteMany({ copyId }, { session })
                    await copies().updateOne(mine, { $set: { dirty: false }, $unset: { plan: 1, joined: 1, reused: 1, cover: 1, group: 1 } }, { session })
                })
            },
        )
    } catch (error) {
        logger.warn({ module: "campaign-copies", copyId, reason: (error as Error)?.name }, "Limpeza de uma cópia de preparação pendente.")
        await copies().updateOne(mine, { $set: { next: Date.now() + REST } }).catch(() => undefined)
    }
    await release(copy)
}
