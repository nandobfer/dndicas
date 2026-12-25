import type { ClientSession } from "mongoose"
import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import type { ChapterStage } from "../../chapters/constants"
import { chapterPreps, type ChapterPrepDoc } from "../../models/chapters"
import { payStage } from "../structure/ai"
import { LEASE, LostLease } from "../structure/job"
import type { RunStage } from "../structure/reading"
import { notifyChapters } from "./realtime"

/** Uma passada do worker sobre a preparação de um capítulo, enquanto a posse e a geração forem dela. */
export interface ChapterJob {
    doc: ChapterPrepDoc
    claim: string
    signal: AbortSignal
    settings: CampaignStructurerSettings
}
const owned = (job: ChapterJob) => ({ _id: job.doc._id, claim: job.claim, generation: job.doc.generation, state: "running" as const })

/** Grava só se a posse e a geração ainda forem desta passada. */
export async function commit(job: ChapterJob, set: Partial<ChapterPrepDoc>, { unset = [], bump = false, session }: { unset?: (keyof ChapterPrepDoc)[]; bump?: boolean; session?: ClientSession } = {}) {
    const now = Date.now()
    const saved = await chapterPreps().updateOne(
        owned(job),
        { $set: { until: now + LEASE, updatedAt: now, ...set }, ...(unset.length ? { $unset: Object.fromEntries(unset.map((key) => [key, 1])) } : {}), ...(bump ? { $inc: { revision: 1 } } : {}) },
        { session },
    )
    if (!saved.matchedCount) throw new LostLease()
}

export async function progress(job: ChapterJob, stage: ChapterStage, done: number, total: number) {
    await commit(job, { progress: { stage, done, total } })
    await notifyChapters(job.doc.campaignId, job.doc.ownerId)
}

/** Paga cada pedido uma vez. O capítulo, a rodada e a etapa vão na chave do gasto, e o custo os lê de volta. */
export const asks =
    (job: ChapterJob): RunStage<ChapterStage> =>
    (stage, schema, request) =>
        payStage(
            {
                campaignId: job.doc.campaignId,
                ownerId: job.doc.ownerId,
                settings: job.settings,
                signal: job.signal,
                budget: job.doc.budget,
                origin: "campaign-chapters",
                round: `${job.doc._id}:${job.doc.round}`,
                keyOf: (name, hash) => `chapters:${job.doc._id}:${job.doc.round}:${name}:${hash}:${job.claim}`,
                owns: async () => Boolean(await chapterPreps().findOne(owned(job), { projection: { _id: 1 } })),
                settled: () => commit(job, { attempts: 0 }),
            },
            stage,
            schema,
            request,
        )

/** Refazer uma parte só não é uma rodada nova. */
export const operationOf = ({ redo }: Pick<ChapterPrepDoc, "redo">) => (redo ? "chapter.redo" : "chapter.run")
