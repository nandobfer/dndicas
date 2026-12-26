import type { ClientSession, mongo } from "mongoose"
import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import type { PregenBatchDoc, PregenDraftDoc, Queued } from "../../models/pregen-drafts"
import type { PregenAsked } from "../../pregens/types"
import { payStage } from "../structure/ai"
import type { Budget } from "../structure/capacity"
import { LEASE, LostLease } from "../structure/job"
import type { RunStage } from "../structure/reading"
import { notifyPregenDrafts } from "./realtime"

/** Uma passada do worker sobre um lote ou um personagem (DND-170), enquanto a posse for dela. */
export interface QueueJob<D extends Queued & { asked?: PregenAsked[]; budget?: Budget }> {
    doc: D
    rows: () => mongo.Collection<D>
    claim: string
    signal: AbortSignal
    settings: CampaignStructurerSettings
}
export type BatchJob = QueueJob<PregenBatchDoc>
export type DraftJob = QueueJob<PregenDraftDoc>
type AnyDoc = Queued & { asked?: PregenAsked[]; budget?: Budget }
export type PregenStage = "group" | "concept" | "sheet" | "story" | "guide"

const owned = <D extends AnyDoc>(job: QueueJob<D>) => ({ _id: job.doc._id, claim: job.claim, busy: true }) as unknown as mongo.Filter<D>

/** Grava só se a posse ainda for desta passada. O documento em memória acompanha, salvo quando a transação pode voltar atrás. */
export async function commit<D extends AnyDoc>(job: QueueJob<D>, set: Partial<D>, { session, bump = false }: { session?: ClientSession; bump?: boolean } = {}) {
    const now = Date.now()
    const change = { $set: { until: now + LEASE, updatedAt: now, ...set }, ...(bump ? { $inc: { revision: 1 } } : {}) } as unknown as mongo.UpdateFilter<D>
    const saved = await job.rows().updateOne(owned(job), change, { session })
    if (!saved.matchedCount) throw new LostLease()
    if (!session) Object.assign(job.doc, set)
}
export async function advance<D extends AnyDoc>(job: QueueJob<D>, set: Partial<D>) {
    await commit(job, set)
    await notifyPregenDrafts(job.doc.campaignId, job.doc.ownerId)
}

/** Refazer sem orientação nova repete o pedido e precisa de outro texto: a resposta vale só na mesma rodada. */
const FRESH: ReadonlySet<PregenStage> = new Set(["group", "concept", "sheet", "story", "guide"])

/** Paga cada pedido uma vez. O personagem, a rodada e a parte vão na chave do gasto, e o custo os lê de volta. */
export const asks =
    <D extends AnyDoc>(job: QueueJob<D>, round: number): RunStage<PregenStage> =>
    (stage, schema, request) =>
        payStage(
            {
                campaignId: job.doc.campaignId,
                ownerId: job.doc.ownerId,
                settings: job.settings,
                signal: job.signal,
                origin: "campaign-pregens",
                budget: job.doc.budget,
                round: `pregen-${job.doc._id}:${stage}:${round}`,
                fresh: FRESH,
                keyOf: (name, hash) => `pregens:${job.doc._id}:${round}:${name}:${hash}:${job.claim}`,
                owns: async () => Boolean(await job.rows().findOne(owned(job), { projection: { _id: 1 } })),
                sending: () => {
                    const { asked = [] } = job.doc
                    const same = (row: PregenAsked) => row.part === stage && row.round === round
                    const calls = (asked.find(same)?.calls ?? 0) + 1
                    return commit(job, { asked: [...asked.filter((row) => !same(row)), { part: stage, round, calls }] } as unknown as Partial<D>)
                },
                settled: () => commit(job, { attempts: 0 } as unknown as Partial<D>),
            },
            stage,
            schema,
            request,
        )
