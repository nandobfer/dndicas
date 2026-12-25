import mongoose from "mongoose"
import type { CoherenceRunState, CoherenceStage } from "../coherence/constants"
import type { Hypothesis, Reading } from "../coherence/types"
import type { Metered } from "../preparation-telemetry-catalog"
import type { StructureFailure } from "../structure/constants"

/**
 * Verificação de coerência e simulação (DND-143), só do mestre. Os achados são refeitos a cada leitura; aqui ficam a leitura da IA, o que o
 * mestre ignorou e a hipótese aberta. Nenhuma outra parte da preparação lê a hipótese, e nada daqui vira fato.
 */
export type CoherenceRunDoc = {
    /** A própria campanha. */
    _id: string
    instance: string
    ownerId: string
    state: CoherenceRunState
    failure?: StructureFailure
    revision: number
    /** Cada início abre uma geração: o resultado de uma anterior nunca é gravado. */
    generation: number
    round: number
    /** Nulo: lê as cenas, os NPCs e as missões. Senão, a simulação que o mestre pediu para analisar. */
    simulation: { revision: number } | null
    /** Leituras que ficaram para a próxima rodada. */
    left: number
    progress: { stage: CoherenceStage; done: number; total: number }
    /** Último pedido aceito: repetir não abre outra rodada. */
    operation?: string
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
/** `at`: quando o mestre o conferiu. `root` e `targets` dizem o que é conferido junto com ele. */
export type CheckedFinding = { key: string; title: string; root: string; targets: string[]; at: number }
/** O que havia quando o mestre mandou verificar: diz o que surgiu e o que foi resolvido desde então. `at`: a última verificação inteira. */
export type CoherenceCheckDoc = { _id: string; at: number; findings: CheckedFinding[]; /** O que havia na verificação anterior; nulo na primeira. */ before: CheckedFinding[] | null }
/** `stamp`: o que a IA leu. `readings` vazio: leu e não achou nada. */
export type CoherenceReadingDoc = { _id: string; campaignId: string; unit: string; stamp: string; readings: Reading[]; createdAt: number }
/** Ignorado com o porquê. Vale para o `stamp`: se a evidência muda, o achado volta. */
export type CoherenceDecisionDoc = { _id: string; campaignId: string; key: string; title: string; stamp: string; reason: string; revision: number; by: string; at: number }

export interface SimulationIdea {
    group: "consequence" | "path"
    title: string
    text: string
    /** Trecho do que a IA recebeu. */
    quote: string
}
export type SimulationDoc = {
    /** A própria campanha: uma hipótese por vez. */
    _id: string
    ownerId: string
    hypothesis: Hypothesis
    context: string
    revision: number
    /** `stamp`: os impactos que a IA leu. */
    reading: { stamp: string; ideas: SimulationIdea[] } | null
    updatedAt: number
}

const collection = <T extends { _id: string }>(name: string) => mongoose.connection.collection<T>(name)
export const coherenceRuns = () => collection<CoherenceRunDoc>("campaign_coherence_runs"),
    coherenceChecks = () => collection<CoherenceCheckDoc>("campaign_coherence_checks"),
    coherenceReadings = () => collection<CoherenceReadingDoc>("campaign_coherence_readings"),
    coherenceDecisions = () => collection<CoherenceDecisionDoc>("campaign_coherence_decisions"),
    simulations = () => collection<SimulationDoc>("campaign_simulations")

export async function coherenceIndexes() {
    await Promise.all([
        coherenceRuns().createIndex({ instance: 1, state: 1, next: 1 }),
        coherenceReadings().createIndex({ campaignId: 1 }),
        coherenceDecisions().createIndex({ campaignId: 1 }),
    ])
}
