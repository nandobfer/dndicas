import mongoose from "mongoose"
import type { DivergenceRunState, DivergenceStage, MatchWay, Verdict } from "../divergence/constants"
import type { EffectReading, MatchReading } from "../divergence/types"
import type { Metered } from "../preparation-telemetry-catalog"
import type { StructureFailure } from "../structure/constants"

/**
 * Divergências entre plano e história (DND-133), só do mestre. Elas são calculadas a cada leitura: aqui ficam apenas o andamento da IA,
 * o que ela leu e o que o mestre decidiu.
 */

export type DivergenceRunDoc = {
    /** A própria campanha. */
    _id: string
    instance: string
    ownerId: string
    /** Analisar sozinha quando os fatos mudam. */
    auto: boolean
    state: DivergenceRunState
    failure?: StructureFailure
    /** Todo pedido, fim e troca de opção avançam a revisão; o andamento do worker, não. */
    revision: number
    /** Cada início abre uma geração: o resultado de uma anterior nunca é gravado. */
    generation: number
    round: number
    progress: { stage: DivergenceStage; done: number; total: number }
    /** Resumo dos fatos e do plano que a última leitura concluída usou. */
    facts?: string
    plan?: string
    attempts: number
    next: number
    claim?: string
    until?: number
    startedAt: number
    updatedAt: number
    finishedAt?: number
    /** Só para a coleta (DND-147). */
    metered?: Metered
}

/** `stamp` e `target`: o fato e o item do plano como a IA os leu. Se um deles mudou, a leitura não vale mais. */
type Read = { _id: string; campaignId: string; generation: number; stamp: string; target: string; createdAt: number }
export type DivergenceReadingDoc = Read & (({ kind: "match" } & MatchReading) | ({ kind: "effect" } & EffectReading))

type Decided = {
    /** `<campanha>:<tipo>:<fato ou divergência>`. */
    _id: string
    campaignId: string
    stamp: string
    revision: number
    /** Último pedido aplicado: repetir não faz nada de novo. */
    operation: string
    updatedAt: number
    updatedBy: string
}
export type DivergenceDecisionDoc = Decided & ({ kind: "match"; key: string; unitId: string | null; way: MatchWay; cleared: boolean } | { kind: "verdict"; key: string; verdict: Verdict | null })

const collection = <T extends { _id: string }>(name: string) => mongoose.connection.collection<T>(name)
export const divergenceRuns = () => collection<DivergenceRunDoc>("campaign_divergence_runs"),
    divergenceReadings = () => collection<DivergenceReadingDoc>("campaign_divergence_readings"),
    divergenceDecisions = () => collection<DivergenceDecisionDoc>("campaign_divergence_decisions")

export async function divergenceIndexes() {
    await Promise.all([
        divergenceRuns().createIndex({ instance: 1, state: 1, next: 1 }),
        divergenceReadings().createIndex({ campaignId: 1, generation: 1 }),
        divergenceDecisions().createIndex({ campaignId: 1, kind: 1 }),
    ])
}
