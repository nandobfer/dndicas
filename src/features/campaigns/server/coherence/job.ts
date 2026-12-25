import type { ClientSession } from "mongoose"
import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import type { CoherenceStage } from "../../coherence/constants"
import { coherenceRuns, type CoherenceRunDoc } from "../../models/coherence"
import { payStage } from "../structure/ai"
import { LEASE, LostLease } from "../structure/job"
import type { RunStage } from "../structure/reading"
import { notifyCoherence } from "./realtime"

/** Uma passada do worker sobre a leitura de uma campanha, enquanto a posse e a geração forem dela. */
export interface CoherenceJob {
    doc: CoherenceRunDoc
    claim: string
    signal: AbortSignal
    settings: CampaignStructurerSettings
}
const owned = (job: CoherenceJob) => ({ _id: job.doc._id, claim: job.claim, generation: job.doc.generation })

/** Grava só se a posse e a geração ainda forem desta passada. */
export async function commit(job: CoherenceJob, set: Partial<CoherenceRunDoc>, { bump = false, session }: { bump?: boolean; session?: ClientSession } = {}) {
    const now = Date.now()
    const saved = await coherenceRuns().updateOne(owned(job), { $set: { until: now + LEASE, updatedAt: now, ...set }, ...(bump ? { $inc: { revision: 1 } } : {}) }, { session })
    if (!saved.matchedCount) throw new LostLease()
}

export async function progress(job: CoherenceJob, stage: CoherenceStage, done: number, total: number) {
    await commit(job, { progress: { stage, done, total } })
    await notifyCoherence(job.doc._id, job.doc.ownerId)
}

/** O nome de cada etapa no registro de respostas e de consumo, comum a todos os trabalhos do agente. */
export type PaidStage = `coherence-${CoherenceStage}`
/** Paga cada pedido uma vez: a mesma cena com o mesmo texto já tem resposta. */
export const asks =
    (job: CoherenceJob): RunStage<PaidStage> =>
    (stage, schema, request) =>
        payStage(
            {
                campaignId: job.doc._id,
                ownerId: job.doc.ownerId,
                settings: job.settings,
                signal: job.signal,
                origin: "campaign-coherence",
                keyOf: (name, hash) => `coherence:${job.doc._id}:${job.doc.round}:${name}:${hash}:${job.claim}`,
                owns: async () => Boolean(await coherenceRuns().findOne(owned(job), { projection: { _id: 1 } })),
                settled: () => commit(job, { attempts: 0 }),
            },
            stage,
            schema,
            request,
        )

export const operationOf = ({ simulation }: Pick<CoherenceRunDoc, "simulation">) => (simulation ? "simulation.run" : "coherence.run")
