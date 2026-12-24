import type { ClientSession } from "mongoose"
import type { z } from "zod"
import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import type { HistoryStage } from "../../history/constants"
import { histories, type HistoryDoc } from "../../models/history"
import { payStage, type StageRequest } from "../structure/ai"
import { LEASE, LostLease } from "../structure/job"
import { notifyHistory } from "./realtime"

/** Uma passada do worker sobre o histórico de uma campanha, enquanto a posse e a geração forem dela (DND-145). */
export interface HistoryJob {
    doc: HistoryDoc
    claim: string
    signal: AbortSignal
    settings: CampaignStructurerSettings
}
export const owned = (job: HistoryJob) => ({ _id: job.doc._id, claim: job.claim, generation: job.doc.generation, state: "running" as const })

export async function commit(job: HistoryJob, set: Partial<HistoryDoc>, { unset = [], bump = false, session }: { unset?: (keyof HistoryDoc)[]; bump?: boolean; session?: ClientSession } = {}) {
    const now = Date.now()
    const saved = await histories().updateOne(
        owned(job),
        { $set: { until: now + LEASE, updatedAt: now, ...set }, ...(unset.length ? { $unset: Object.fromEntries(unset.map((key) => [key, 1])) } : {}), ...(bump ? { $inc: { revision: 1 } } : {}) },
        { session },
    )
    if (!saved.matchedCount) throw new LostLease()
}

export const HISTORY_ORIGIN = "campaign-history"
export const runStage = <T extends z.ZodType>(job: HistoryJob, stage: HistoryStage, schema: T, request: StageRequest) =>
    payStage(
        {
            campaignId: job.doc._id,
            ownerId: job.doc.ownerId,
            settings: job.settings,
            signal: job.signal,
            origin: HISTORY_ORIGIN,
            keyOf: (name, hash) => `history:${job.doc._id}:${job.doc.round}:${name}:${hash}:${job.claim}`,
            owns: async () => Boolean(await histories().findOne(owned(job), { projection: { _id: 1 } })),
            settled: () => commit(job, { attempts: 0 }),
        },
        stage,
        schema,
        request,
    )

export async function progress(job: HistoryJob, stage: HistoryStage, done: number, total: number) {
    await commit(job, { progress: { stage, done, total } })
    await notifyHistory(job.doc._id, job.doc.ownerId)
}
