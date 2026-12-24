import type { ClientSession } from "mongoose"
import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import type { ArcStage } from "../../arcs/constants"
import { arcRuns, type ArcRunDoc } from "../../models/arcs"
import { payStage } from "../structure/ai"
import { LEASE, LostLease } from "../structure/job"
import type { RunStage } from "../structure/reading"
import { notifyArcs } from "./realtime"

/** Uma passada do worker sobre a leitura de uma campanha, enquanto a posse e a geração forem dela. */
export interface ArcJob {
    doc: ArcRunDoc
    claim: string
    signal: AbortSignal
    settings: CampaignStructurerSettings
}
const owned = (job: ArcJob) => ({ _id: job.doc._id, claim: job.claim, generation: job.doc.generation })

/** Grava só se a posse e a geração ainda forem desta passada. */
export async function commit(job: ArcJob, set: Partial<ArcRunDoc>, { bump = false, session }: { bump?: boolean; session?: ClientSession } = {}) {
    const now = Date.now()
    const saved = await arcRuns().updateOne(owned(job), { $set: { until: now + LEASE, updatedAt: now, ...set }, ...(bump ? { $inc: { revision: 1 } } : {}) }, { session })
    if (!saved.matchedCount) throw new LostLease()
}

export async function progress(job: ArcJob, stage: ArcStage, done: number, total: number) {
    await commit(job, { progress: { stage, done, total } })
    await notifyArcs(job.doc._id, job.doc.ownerId)
}

/** O nome de cada etapa no registro de respostas e de consumo, comum a todos os trabalhos do agente. */
export const paidStage = <S extends ArcStage>(stage: S) => `arc-${stage}` as const

/** Paga cada pedido uma vez: o mesmo pedido já tem resposta. */
export const asks =
    (job: ArcJob, asked?: string): RunStage<ArcStage> =>
    (stage, schema, request) =>
        payStage(
            {
                campaignId: job.doc._id,
                ownerId: job.doc.ownerId,
                settings: job.settings,
                signal: job.signal,
                origin: "campaign-arcs",
                ...(asked ? { round: asked, fresh: new Set([paidStage(stage) as ArcStage]) } : {}),
                keyOf: (name, hash) => `arcs:${job.doc._id}:${job.doc.round}:${name}:${hash}:${job.claim}`,
                owns: async () => Boolean(await arcRuns().findOne(owned(job), { projection: { _id: 1 } })),
                settled: () => commit(job, { attempts: 0 }),
            },
            // A resposta é guardada junto com as de outras etapas do mesmo agente.
            paidStage(stage) as ArcStage,
            schema,
            request,
        )
