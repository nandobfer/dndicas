import mongoose, { type ClientSession } from "mongoose"
import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import { DomainError } from "@/lib/api/route"
import type { AssemblyStage } from "../../../atlas/assembly-schema"
import { assemblies, type AssemblyDoc } from "../../../models/atlas-assembly"
import { ownerTransaction } from "../../journal/entries"
import type { JournalViewer } from "../../journal/visibility"
import { payStage } from "../../structure/ai"
import { LEASE, LostLease, StageError } from "../../structure/job"
import type { StageRequest } from "../../structure/ai"
import type { z } from "zod"
import { announceAtlas, lockAtlas, trackAtlas } from "../realtime"

export const ASSEMBLY_ORIGIN = "campaign-atlas"

/** Uma passada do worker sobre a montagem de uma campanha, enquanto a posse e a geração forem dela. */
export interface AssemblyJob {
    doc: AssemblyDoc
    claim: string
    signal: AbortSignal
    settings: CampaignStructurerSettings
}
const owned = (job: AssemblyJob) => ({ _id: job.doc._id, claim: job.claim, generation: job.doc.generation, state: "running" as const })

export async function commit(job: AssemblyJob, set: Partial<AssemblyDoc>, { unset = [], session }: { unset?: (keyof AssemblyDoc)[]; session?: ClientSession } = {}) {
    const now = Date.now()
    const saved = await assemblies().updateOne(owned(job), { $set: { until: now + LEASE, updatedAt: now, ...set }, ...(unset.length ? { $unset: Object.fromEntries(unset.map((key) => [key, 1])) } : {}) }, { session })
    if (!saved.matchedCount) throw new LostLease()
}
/** Esta leitura está no que foi autorizado? Uma montagem pedida por uma aprovação não tem lista: lê tudo o que é novo. */
export const mayPay = ({ doc }: AssemblyJob, key: string) => !doc.approved || doc.approved.includes(key)
export async function requireLease(job: AssemblyJob) {
    if (job.signal.aborted || !(await assemblies().findOne(owned(job), { projection: { _id: 1 } }))) throw new LostLease()
}

/** Uma escrita que só vale se a posse ainda for desta passada, conferida na mesma transação: parar no meio não deixa nada para trás. */
export const guarded = <T>(job: AssemblyJob, fn: (session: ClientSession) => Promise<T>, set: Partial<AssemblyDoc> = {}): Promise<T> =>
    mongoose.connection.transaction(async (session) => {
        await commit(job, set, { session })
        return fn(session)
    }) as Promise<T>

/** Grava o que veio de um pedido pago. Só aqui, na mesma transação, os itens dele deixam de contar como enviados e sem resposta. */
export const settle = <T>(job: AssemblyJob, items: readonly string[], fn: (session: ClientSession) => Promise<T>, set: Partial<AssemblyDoc> = {}): Promise<T> =>
    guarded(
        job,
        async (session) => {
            await assemblies().updateOne({ _id: job.doc._id }, { $pull: { asked: { $in: [...items] } } }, { session })
            return fn(session)
        },
        set,
    )

export async function progress(job: AssemblyJob, stage: AssemblyStage, done: number, total: number) {
    await commit(job, { progress: { stage, done, total } })
    await announceAtlas(job.doc._id, job.doc.ownerId, [])
}

/**
 * Um pedido de texto ao Estruturador. O mesmo conteúdo nunca é pago duas vezes na campanha: o envio de cada item é gravado antes da chamada, e
 * um que ficou sem resposta gravada (`settle`) só sai de novo quando o mestre manda montar, mesmo que o lote ou a numeração mudem até lá.
 */
export async function ask<T extends z.ZodType>(job: AssemblyJob, stage: "places" | "maps", schema: T, request: StageRequest, items: readonly string[]): Promise<z.infer<T>> {
    const { _id: campaignId, ownerId, round } = job.doc
    // As instruções de cada etapa são diferentes: as respostas nunca se confundem com as da estruturação.
    const name = `atlas-${stage}` as const
    let sent = false
    let refused: unknown
    const sending = async () => {
        const now = Date.now()
        const saved = await assemblies().updateOne({ ...owned(job), asked: { $nin: [...items] } }, { $addToSet: { asked: { $each: [...items] } }, $set: { until: now + LEASE, updatedAt: now } })
        if (!saved.matchedCount) {
            await requireLease(job)
            throw new StageError("interrupted", true)
        }
        sent = true
    }
    try {
        return await payStage(
            {
                campaignId,
                ownerId,
                settings: job.settings,
                signal: job.signal,
                origin: ASSEMBLY_ORIGIN,
                keyOf: (name, hash) => `atlas:${campaignId}:${round}:${name}:${hash}`,
                owns: async () => Boolean(await assemblies().findOne(owned(job), { projection: { _id: 1 } })),
                sending: () =>
                    sending().catch((error: unknown) => {
                        refused = error
                        throw error
                    }),
                settled: () => commit(job, { attempts: 0 }),
            },
            name,
            schema,
            request,
        )
    } catch (error) {
        if (error instanceof LostLease) throw error
        throw refused ?? (sent ? new StageError("interrupted", true) : error)
    }
}

/**
 * Uma escrita da IA no atlas: vale inteira ou não vale, com a posse conferida na mesma transação. O que cada jogador recebe antes e depois
 * precisa ser idêntico; se não for, nada é gravado.
 */
export async function assemblyWrite<T>(job: AssemblyJob, fn: (viewer: JournalViewer, session: ClientSession) => Promise<T>): Promise<T> {
    const { _id: campaignId, ownerId } = job.doc
    const result = await ownerTransaction(campaignId, ownerId, async (viewer, session) => {
        await commit(job, {}, { session })
        await lockAtlas(campaignId, session)
        const tracked = await trackAtlas(campaignId, session, () => fn(viewer, session))
        if (tracked.readers.length) throw new StageError("internal", true)
        return tracked.result
    }).catch((error: unknown) => {
        throw error instanceof DomainError && (error.status === 403 || error.status === 404 || error.code === "ARCHIVED") ? new StageError("access", true) : error
    })
    await announceAtlas(campaignId, ownerId, [])
    return result
}
