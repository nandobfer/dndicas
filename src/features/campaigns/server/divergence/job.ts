import type { ClientSession } from "mongoose"
import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import type { DivergenceStage } from "../../divergence/constants"
import { divergenceRuns, type DivergenceRunDoc } from "../../models/divergences"
import { payStage } from "../structure/ai"
import { LEASE, LostLease } from "../structure/job"
import type { RunStage } from "../structure/reading"
import { notifyDivergences } from "./realtime"

/** Uma passada do worker sobre a análise de uma campanha, enquanto a posse e a geração forem dela. */
export interface DivergenceJob {
    doc: DivergenceRunDoc
    claim: string
    signal: AbortSignal
    settings: CampaignStructurerSettings
}
const owned = (job: DivergenceJob) => ({ _id: job.doc._id, claim: job.claim, generation: job.doc.generation })

/** Grava só se a posse e a geração ainda forem desta passada. */
export async function commit(job: DivergenceJob, set: Partial<DivergenceRunDoc>, { bump = false, session }: { bump?: boolean; session?: ClientSession } = {}) {
    const now = Date.now()
    const saved = await divergenceRuns().updateOne(owned(job), { $set: { until: now + LEASE, updatedAt: now, ...set }, ...(bump ? { $inc: { revision: 1 } } : {}) }, { session })
    if (!saved.matchedCount) throw new LostLease()
}

export async function progress(job: DivergenceJob, stage: DivergenceStage, done: number, total: number) {
    await commit(job, { progress: { stage, done, total } })
    await notifyDivergences(job.doc._id, job.doc.ownerId)
}

/** O nome de cada etapa no registro de respostas e de consumo, comum a todos os trabalhos do agente. */
export const paidStage = <S extends DivergenceStage>(stage: S) => `divergence-${stage}` as const

/** Paga cada pedido uma vez: os mesmos fatos diante do mesmo capítulo já têm resposta. */
export const asks =
    (job: DivergenceJob): RunStage<DivergenceStage> =>
    (stage, schema, request) =>
        payStage(
            {
                campaignId: job.doc._id,
                ownerId: job.doc.ownerId,
                settings: job.settings,
                signal: job.signal,
                origin: "campaign-divergences",
                keyOf: (name, hash) => `divergences:${job.doc._id}:${job.doc.round}:${name}:${hash}:${job.claim}`,
                owns: async () => Boolean(await divergenceRuns().findOne(owned(job), { projection: { _id: 1 } })),
                settled: () => commit(job, { attempts: 0 }),
            },
            // A resposta é guardada junto com as de outras etapas do mesmo agente.
            paidStage(stage) as DivergenceStage,
            schema,
            request,
        )
