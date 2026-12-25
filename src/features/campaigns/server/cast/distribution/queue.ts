import { randomUUID } from "node:crypto"
import { isAnalysing, type AnalysisFailure } from "../../../cast/distribution/constants"
import { distributions, idleDistribution, type DistributionAnalysis, type DistributionDoc } from "../../../models/cast-distribution"
import { instance } from "../../materials/uploads"
import { countRequest } from "../../preparation-telemetry"

export interface Asked {
    sceneId: string
    /** Pedido que o mestre confirmou; nulo, a autorização dada no preparo. */
    quote: string | null
}
type Queue = Pick<DistributionDoc, "analyses" | "lots">
/** A fila ainda é a que foi lida: quem a regrava inteira não apaga o que entrou no meio. */
export const unchanged = ({ analyses, lots }: Queue) => ({ analyses, lots: lots ?? { $exists: false } })

/**
 * Põe as cenas de um pedido na fila da IA, todas numa gravação só: o worker vê o pedido inteiro ou nada dele. Uma cena que já está na fila não
 * entra de novo, nem com dois cliques ao mesmo tempo. Sem `by`, é a autorização do preparo, que vale uma vez por cena.
 */
export async function queueAnalyses(sessionId: string, scenes: readonly Asked[], model: string, by?: { campaignId: string; ownerId: string }): Promise<number> {
    const wanted = new Map(scenes.map((row) => [row.sceneId, row.quote]))
    if (by) await distributions().updateOne({ _id: sessionId }, { $setOnInsert: { ...by, instance: instance(), auto: null, updatedAt: Date.now(), ...idleDistribution() } }, { upsert: true })
    for (;;) {
        const doc = await distributions().findOne({ _id: sessionId })
        if (!doc || (!by && doc.auto?.model !== model)) return 0
        const old = new Map(doc.analyses.map((row) => [row.sceneId, row]))
        const fresh = [...wanted].filter(([sceneId]) => !isAnalysing(old.get(sceneId)?.state) && (by || !doc.auto!.done.includes(sceneId)))
        if (!fresh.length) return 0
        const at = Date.now(), lot = randomUUID()
        const added = new Map(
            fresh.map(([sceneId, quote]): [string, DistributionAnalysis] => {
                const before = old.get(sceneId)
                return [sceneId, { sceneId, state: "queued", failure: null, round: (before?.round ?? 0) + 1, model, quote, key: before?.key ?? null, reused: before?.reused ?? false, lot, at }]
            }),
        )
        const analyses = [...doc.analyses.filter((row) => !added.has(row.sceneId)), ...added.values()]
        const lots = [...(doc.lots ?? []), { id: lot, scenes: added.size, results: [] }]
        const saved = await distributions().updateOne(
            { _id: sessionId, ...unchanged(doc), ...(by ? {} : { auto: doc.auto }) },
            by
                ? { $set: { ...by, instance: instance(), busy: true, failed: false, attempts: 0, next: at, analyses, lots, updatedAt: at }, $inc: { asked: 1 } }
                : { $set: { busy: true, next: at, analyses, lots, auto: { ...doc.auto!, done: [...doc.auto!.done, ...added.keys()] } } },
        )
        if (!saved.matchedCount) continue
        // Um pedido é uma execução, com quantas cenas tiver.
        countRequest("placement.run", 1, !by ? "auto" : added.size > 1 ? "batch" : "one")
        return added.size
    }
}

/** A fila com tudo o que estava em curso encerrado. O que já tinha sido enviado pode ter sido cobrado. */
export function closeQueue({ analyses, lots = [] }: Queue, failure: Extract<AnalysisFailure, "stopped" | "internal">) {
    const at = Date.now()
    const reason = (row: DistributionAnalysis) => (row.state === "sent" ? ("interrupted" as const) : failure)
    const open = analyses.filter((row) => isAnalysing(row.state))
    return {
        analyses: analyses.map((row) => (isAnalysing(row.state) ? { ...row, state: "failed" as const, failure: reason(row), at } : row)),
        lots: lots.map((lot) => ({ ...lot, results: [...lot.results, ...open.flatMap((row) => (row.lot === lot.id ? [{ sceneId: row.sceneId, round: row.round, failure: reason(row), reused: false, people: row.people ?? 0, missing: 0, changes: 0, ms: 0 }] : []))] })),
    }
}
