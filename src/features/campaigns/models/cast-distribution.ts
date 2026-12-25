import mongoose from "mongoose"
import type { AnalysisFailure, AnalysisState } from "../cast/distribution/constants"
import type { OccurrenceRecord } from "../cast/distribution/types"
import type { Metered } from "../preparation-telemetry-catalog"

/** Análise de uma cena da mesa pela IA. Uma por mapa: a resposta vale para todos os que estão nele. */
export interface DistributionAnalysis {
    sceneId: string
    state: AnalysisState
    failure: AnalysisFailure | null
    /** Conta os pedidos: vai na chave do gasto. */
    round: number
    /** Modelo que o mestre viu ao autorizar, como `provedor/modelo`. */
    model: string
    /** Pedido que a estimativa mostrou ao mestre; nulo, a autorização dada no preparo, que vale para o que estiver pronto. */
    quote: string | null
    /** Impressão do que foi analisado; diferente dela, a cena mudou depois. */
    key: string | null
    /** Aproveitou uma resposta já paga. */
    reused: boolean
    /** Pedido de que faz parte; ausente nas de antes dele existir. */
    lot?: string
    /** Quantos foram no pedido à IA, contados ao enviar. */
    people?: number
    at: number
}
/** Como terminou a análise de uma cena: só contagens. */
export interface AnalysisResult {
    sceneId: string
    round: number
    failure: AnalysisFailure | null
    reused: boolean
    people: number
    /** Quantos ficaram sem resposta que servisse. */
    missing: number
    changes: number
    ms: number
}
/** As cenas de uma mesma confirmação. Sai da lista quando a última termina, com um resumo só. */
export interface AnalysisLot {
    id: string
    scenes: number
    results: AnalysisResult[]
}

/**
 * Distribuição do elenco de uma sessão nas cenas (DND-157). O `_id` é o da sessão no plano. Só guarda o pedido e a posse: quem entra, onde
 * e o que falta é calculado na leitura, para nunca ficar velho.
 */
export interface DistributionDoc {
    _id: string
    campaignId: string
    instance: string
    ownerId: string
    /** Sobe a cada pedido. O que chega durante uma passada pede outra. */
    asked: number
    /** Último pedido atendido. */
    done: number
    busy: boolean
    attempts: number
    next: number
    claim?: string
    until?: number
    /** A última passada parou por erro, e não por falta de algo. */
    failed: boolean
    analyses: DistributionAnalysis[]
    /** Pedidos em curso. O resultado de cada cena entra junto com o estado dela, para sobreviver a uma queda do servidor. */
    lots?: AnalysisLot[]
    /** Autorização dada ao preparar o elenco: uma análise por cena da mesa, quando ela tiver mapa e fichas. */
    auto: { model: string; done: string[] } | null
    /** O que o mestre escolheu da última vez ao preparar o elenco. */
    wantsAi?: { on: boolean; at: number }
    updatedAt: number
    /** Só para a coleta (DND-147) e só em memória: o tempo de cada pedido já está em `lots`. */
    metered?: Metered
}
/** Sessão que ainda não pediu nada. */
export const idleDistribution = () => ({ asked: 0, done: 0, busy: false, attempts: 0, next: 0, failed: false, analyses: [] })
export const distributions = () => mongoose.connection.collection<DistributionDoc>("campaign_distributions")

/** O que se decidiu de uma ocorrência. O `_id` é a chave dela, que começa pelo id do participante. */
export interface OccurrenceDoc extends Omit<OccurrenceRecord, "key"> {
    _id: string
    campaignId: string
    castId: string
    sessionId: string
    revision: number
    updatedAt: number
}
export const occurrences = () => mongoose.connection.collection<OccurrenceDoc>("campaign_cast_occurrences")

export async function distributionIndexes() {
    await Promise.all([
        distributions().createIndex({ instance: 1, busy: 1, next: 1 }),
        distributions().createIndex({ campaignId: 1, "wantsAi.at": -1 }),
        occurrences().createIndex({ campaignId: 1, sessionId: 1 }),
        occurrences().createIndex({ campaignId: 1, castId: 1 }),
    ])
}
