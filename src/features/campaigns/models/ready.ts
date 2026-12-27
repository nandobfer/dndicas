import mongoose from "mongoose"
import type { Metered } from "../preparation-telemetry-catalog"
import type { ReadyLevel, RunState, StepResult, StepState } from "../ready/constants"

/**
 * Conferência da sessão (DND-138). Os estados saem das telas de cada recurso; aqui ficam só o aceite do mestre, com a impressão do que
 * ele viu, e o andamento de "Preparar tudo".
 */
export interface ReadyMarkDoc {
    /** `<sessão>:<item>` */
    _id: string
    campaignId: string
    sessionId: string
    key: string
    stamp: string
    /** Guardada na primeira vez em que o recurso apareceu pronto, sem aceite do mestre. */
    auto: boolean
    /** Num lugar, a cena da mesa ou a imagem ligada: cada uma tem a própria marca. */
    of?: string
    updatedAt: number
}
export interface ReadyStep {
    key: string
    name: string
    state: StepState
    note: string
    /** Ausente: ainda não terminou, ou é de antes da DND-181. */
    result?: StepResult
    /** No elenco, a etapa só tenta acertar o PV de uma ficha pronta: quem diz se deu certo é `CastFix.done`. */
    fix?: true
    /** Previsto ao começar. Ausente: sem custo; nulo: sem preço conhecido. */
    usd?: number | null
    /** Etapa do mapa em curso. */
    phase?: "search" | "describe" | "plan" | "image" | "link"
    /** Rascunho do Battlemaps aberto para a cena. */
    draft?: string
    /** Marca do texto da cena de que saiu o rascunho. */
    ground?: string
}
export type HeldDraft = Required<Pick<ReadyStep, "draft">> & Pick<ReadyStep, "phase" | "ground">
export interface ReadyRunDoc {
    /** A sessão: uma rodada por vez. */
    _id: string
    campaignId: string
    ownerId: string
    instance: string
    operation: string
    level: ReadyLevel
    scenes: string[] | null
    only: string[] | null
    limitUsd: number | null
    /** Cada planta pode ganhar uma correção automática (DND-158). */
    repair?: boolean
    /** Pedida por "Preparar one-shot" (DND-174): ela não repete sozinha a arte de um mapa que pode ter sido cobrada. */
    coordinated?: true
    state: RunState
    /** O roteiro já existe e os passos seguintes já foram listados. */
    expanded: boolean
    steps: ReadyStep[]
    /** Rascunhos de mapa abertos por rodadas anteriores, por cena. Só ficam conhecidos: quem pede algo neles é um passo desta rodada. */
    drafts?: Record<string, HeldDraft>
    /** O que deixou a última rodada de "Preparar one-shot" que outra substituiu: o coordenador pode não ter lido a tempo. */
    past?: { operation: string; results: Record<string, StepResult> }
    attempts: number
    next: number
    claim?: string
    until?: number
    startedAt: number
    updatedAt: number
    /** Só para a coleta (DND-147). */
    metered?: Metered
}
export const readyMarks = () => mongoose.connection.collection<ReadyMarkDoc>("campaign_ready_marks")
export const readyRuns = () => mongoose.connection.collection<ReadyRunDoc>("campaign_ready_runs")

export async function readyIndexes() {
    await Promise.all([readyMarks().createIndex({ campaignId: 1, sessionId: 1 }), readyRuns().createIndex({ instance: 1, state: 1, next: 1 }), readyRuns().createIndex({ campaignId: 1 })])
}

/** A marca de um lugar acompanha a cena quando ela muda de sessão; as outras são da sessão. */
export const markIdOf = (sessionId: string, key: string, of?: string) => (of ? `${key}:${of}` : `${sessionId}:${key}`)
export const markOf = (campaignId: string, sessionId: string, key: string, of?: string) => ({ campaignId, sessionId, key, ...(of ? { of } : {}), updatedAt: Date.now() })
