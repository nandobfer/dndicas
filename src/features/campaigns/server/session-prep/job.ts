import type { ClientSession } from "mongoose"
import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import { sessionPreps, type SessionPrepDoc } from "../../models/session-prep"
import type { PrepStage } from "../../session-prep/constants"
import { payStage } from "../structure/ai"
import { LEASE, LostLease } from "../structure/job"
import type { RunStage } from "../structure/reading"
import { notifyPreps } from "./realtime"

/** Uma passada do worker sobre a preparação de uma sessão, enquanto a posse e a geração forem dela. */
export interface PrepJob {
    doc: SessionPrepDoc
    claim: string
    signal: AbortSignal
    settings: CampaignStructurerSettings
}
const owned = (job: PrepJob) => ({ _id: job.doc._id, claim: job.claim, generation: job.doc.generation, state: "running" as const })

/** Grava só se a posse e a geração ainda forem desta passada. */
export async function commit(job: PrepJob, set: Partial<SessionPrepDoc>, { unset = [], bump = false, session }: { unset?: (keyof SessionPrepDoc)[]; bump?: boolean; session?: ClientSession } = {}) {
    const now = Date.now()
    const saved = await sessionPreps().updateOne(
        owned(job),
        { $set: { until: now + LEASE, updatedAt: now, ...set }, ...(unset.length ? { $unset: Object.fromEntries(unset.map((key) => [key, 1])) } : {}), ...(bump ? { $inc: { revision: 1 } } : {}) },
        { session },
    )
    if (!saved.matchedCount) throw new LostLease()
}

export async function progress(job: PrepJob, stage: PrepStage, done: number, total: number) {
    await commit(job, { progress: { stage, done, total } })
    await notifyPreps(job.doc.campaignId, job.doc.ownerId)
}

/** Ler e conferir as fontes dá sempre no mesmo; já "Refazer" sem orientação repete o pedido e precisa de um texto novo. */
const FRESH: ReadonlySet<PrepStage> = new Set(["outline", "scene", "frame"])

/** Paga cada pedido uma vez. A sessão, a rodada e a etapa vão na chave do gasto, e o custo os lê de volta. */
export const asks =
    (job: PrepJob): RunStage<PrepStage> =>
    (stage, schema, request) =>
        payStage(
            {
                campaignId: job.doc.campaignId,
                ownerId: job.doc.ownerId,
                settings: job.settings,
                signal: job.signal,
                budget: job.doc.budget,
                origin: "campaign-sessions",
                round: `${job.doc._id}:${job.doc.round}`,
                fresh: FRESH,
                keyOf: (name, hash) => `sessions:${job.doc._id}:${job.doc.round}:${name}:${hash}:${job.claim}`,
                owns: async () => Boolean(await sessionPreps().findOne(owned(job), { projection: { _id: 1 } })),
                settled: () => commit(job, { attempts: 0 }),
            },
            stage,
            schema,
            request,
        )

/** Refazer um trecho ou uma cena não é uma rodada nova. */
export const operationOf = ({ rewrite }: Pick<SessionPrepDoc, "rewrite">) => (rewrite ? "session.redo" : "session.run")
