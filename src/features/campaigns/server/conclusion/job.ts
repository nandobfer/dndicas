import type { ClientSession } from "mongoose"
import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import type { ConclusionStage } from "../../conclusion/constants"
import { conclusions, type ConclusionDoc } from "../../models/conclusion"
import { payStage } from "../structure/ai"
import { LEASE, LostLease } from "../structure/job"
import type { RunStage } from "../structure/reading"
import { notifyConclusion } from "./realtime"

export const CONCLUSION_ORIGIN = "campaign-conclusion"

/** Uma passada do worker sobre as sugestões de uma campanha, enquanto a posse e a geração forem dela. */
export interface ConclusionJob {
    doc: ConclusionDoc
    claim: string
    signal: AbortSignal
    settings: CampaignStructurerSettings
}
const owned = (job: ConclusionJob) => ({ _id: job.doc._id, claim: job.claim, generation: job.doc.generation })

/** Grava só se a posse e a geração ainda forem desta passada: continuar a história ou parar no meio descarta o que estava no caminho. */
export async function commit(job: ConclusionJob, set: Partial<ConclusionDoc>, session?: ClientSession) {
    const now = Date.now()
    const saved = await conclusions().updateOne(owned(job), { $set: { until: now + LEASE, updatedAt: now, ...set } }, { session })
    if (!saved.matchedCount) throw new LostLease()
}

export async function progress(job: ConclusionJob, stage: ConclusionStage, done: number, total: number) {
    await commit(job, { progress: { stage, done, total } })
    await notifyConclusion(job.doc._id, job.doc.ownerId)
}

export type PaidStage = `conclusion-${ConclusionStage}`
/** Ler o mesmo trecho nunca é pago duas vezes; escrever de novo é o que uma rodada nova pede. */
const FRESH: ReadonlySet<PaidStage> = new Set<PaidStage>(["conclusion-write"])
export const asks =
    (job: ConclusionJob): RunStage<PaidStage> =>
    (stage, schema, request) =>
        payStage(
            {
                campaignId: job.doc._id,
                ownerId: job.doc.ownerId,
                settings: job.settings,
                signal: job.signal,
                origin: CONCLUSION_ORIGIN,
                round: `conclusion-${job.doc.round}`,
                fresh: FRESH,
                keyOf: (name, hash) => `conclusion:${job.doc._id}:${job.doc.round}:${name}:${hash}:${job.claim}`,
                owns: async () => Boolean(await conclusions().findOne(owned(job), { projection: { _id: 1 } })),
                settled: () => commit(job, { attempts: 0 }),
            },
            stage,
            schema,
            request,
        )
