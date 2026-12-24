import type { ClientSession } from "mongoose"
import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import { reconcileRuns, type ReconcileRunDoc } from "../../models/reconcile"
import { payStage } from "../structure/ai"
import { LEASE, LostLease } from "../structure/job"
import type { RunStage } from "../structure/reading"

/** Uma passada do worker sobre os ajustes de uma campanha, enquanto a posse e a geração forem dela. */
export interface ReconcileJob {
    doc: ReconcileRunDoc
    claim: string
    signal: AbortSignal
    settings: CampaignStructurerSettings
}
const owned = (job: ReconcileJob) => ({ _id: job.doc._id, claim: job.claim, generation: job.doc.generation })

/** Grava só se a posse e a geração ainda forem desta passada. */
export async function commit(job: ReconcileJob, set: Partial<ReconcileRunDoc>, { bump = false, session }: { bump?: boolean; session?: ClientSession } = {}) {
    const now = Date.now()
    const saved = await reconcileRuns().updateOne(owned(job), { $set: { until: now + LEASE, updatedAt: now, ...set }, ...(bump ? { $inc: { revision: 1 } } : {}) }, { session })
    if (!saved.matchedCount) throw new LostLease()
}

export type ReconcileStage = "reconcile-adapt" | "reconcile-another"
/** Paga cada pedido uma vez: o mesmo texto diante dos mesmos fatos já tem resposta. */
export const asks =
    (job: ReconcileJob): RunStage<ReconcileStage> =>
    (stage, schema, request) =>
        payStage(
            {
                campaignId: job.doc._id,
                ownerId: job.doc.ownerId,
                settings: job.settings,
                signal: job.signal,
                origin: "campaign-reconcile",
                keyOf: (name, hash) => `reconcile:${job.doc._id}:${job.doc.round}:${name}:${hash}:${job.claim}`,
                owns: async () => Boolean(await reconcileRuns().findOne(owned(job), { projection: { _id: 1 } })),
                settled: () => commit(job, { attempts: 0 }),
            },
            stage,
            schema,
            request,
        )
