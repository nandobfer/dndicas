import type { ClientSession } from "mongoose"
import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import { castMembers, type CastMemberDoc } from "../../models/cast"
import { payStage } from "../structure/ai"
import { LEASE, LostLease, StageError } from "../structure/job"
import type { RunStage } from "../structure/reading"
import { notifyCast } from "./realtime"

/** Uma passada do worker sobre um participante, enquanto a posse for dela. */
export interface CastJob {
    doc: CastMemberDoc
    claim: string
    signal: AbortSignal
    settings: CampaignStructurerSettings
}
export type CastStage = "sheet" | "fix"
const owned = (job: CastJob) => ({ _id: job.doc._id, claim: job.claim, busy: true })

/** Grava só se a posse ainda for desta passada. O documento em memória acompanha, salvo quando a transação pode voltar atrás. */
export async function commit(job: CastJob, set: Partial<CastMemberDoc>, { session, bump = false }: { session?: ClientSession; bump?: boolean } = {}) {
    const now = Date.now()
    const saved = await castMembers().updateOne(owned(job), { $set: { until: now + LEASE, updatedAt: now, ...set }, ...(bump ? { $inc: { revision: 1 } } : {}) }, { session })
    if (!saved.matchedCount) throw new LostLease()
    if (!session) Object.assign(job.doc, set)
}
export async function advance(job: CastJob, set: Partial<CastMemberDoc>) {
    await commit(job, set)
    await notifyCast(job.doc.campaignId, job.doc.ownerId)
}

/** Refazer sem orientação nova repete o pedido e precisa de outro texto: a resposta vale só na mesma rodada. */
const FRESH: ReadonlySet<CastStage> = new Set(["sheet", "fix"])

/** Paga cada pedido uma vez. O participante, a rodada e a etapa vão na chave do gasto, e o custo os lê de volta. */
export const asks =
    (job: CastJob): RunStage<CastStage> =>
    (stage, schema, request) =>
        payStage(
            {
                campaignId: job.doc.campaignId,
                ownerId: job.doc.ownerId,
                settings: job.settings,
                signal: job.signal,
                origin: "campaign-cast",
                round: `cast-${job.doc._id}:${job.doc.round}`,
                fresh: FRESH,
                keyOf: (name, hash) => `cast:${job.doc._id}:${job.doc.round}:${name}:${hash}:${job.claim}`,
                owns: async () => Boolean(await castMembers().findOne(owned(job), { projection: { _id: 1 } })),
                sending: () => {
                    const { asked = [], round, fix } = job.doc
                    // O pedido de antes saiu e a resposta se perdeu: pode ter sido cobrado, e a ficha não depende dele.
                    if (stage === "fix" && fix?.asked === round) throw new StageError("provider", true)
                    const calls = (asked.find((row) => row.round === round)?.calls ?? 0) + 1
                    return commit(job, { asked: [...asked.filter((row) => row.round !== round), { round, calls }], ...(stage === "fix" ? { fix: { ...fix, allowed: true, asked: round } } : {}) })
                },
                settled: () => commit(job, { attempts: 0 }),
            },
            stage,
            schema,
            request,
        )
