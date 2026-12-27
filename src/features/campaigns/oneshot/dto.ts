import type { ReadyKind, ReadyLevel, ReadyState, StepResult } from "../ready/constants"
import type { OneShotPause, OneShotRunState, OneShotStage, OneShotStep } from "./constants"

/** O que a Visão geral da one-shot mostra (DND-174). Só o mestre lê. */

/** Um pedaço de uma etapa: um material, um capítulo ou uma sessão. */
export interface OneShotPart {
    id: string
    title: string
    stage: OneShotStage
    detail: string
}
export interface OneShotStageDto {
    step: OneShotStep
    stage: OneShotStage
    detail: string
    parts: OneShotPart[]
}
/** O que falta para jogar uma sessão, pelos estados da Conferência. */
export interface OneShotPending {
    kind: ReadyKind
    state: ReadyState
    count: number
}
export interface OneShotSessionDto {
    id: string
    title: string
    chapterId: string
    chapter: string
    lived: boolean
    /** Os trechos do roteiro existem e nada neles espera o mestre. */
    scriptReady: boolean
    /** A Conferência não tem pendência. */
    tableReady: boolean
    pending: OneShotPending[]
}
export interface OneShotRunDto {
    id: string
    state: OneShotRunState
    level: ReadyLevel
    limitUsd: number | null
    step: OneShotStep | null
    pause: { kind: OneShotPause; /** O previsto da etapa que esperou. Nulo: sem preço conhecido. */ usd: number | null } | null
    failure: string | null
    /** Previsto das etapas que esta rodada já pediu. */
    estimated: { usd: number; partial: boolean }
    /** Pago na campanha desde que a rodada começou. `unknown`: respostas sem preço informado. */
    spent: { usd: number; unknown: number }
    /** O que as preparações das sessões, pedidas por esta rodada, deixaram. Não é o que falta agora. */
    results: { kind: ReadyKind; result: StepResult; count: number }[]
    startedAt: string
}
/** O passo que a tela destaca. */
export const ONE_SHOT_ACTIONS = ["start", "materials", "story", "chapters", "maps", "budget", "continue", "check"] as const
export type OneShotAction = (typeof ONE_SHOT_ACTIONS)[number]

export interface OneShotDto {
    campaignId: string
    canEdit: boolean
    ai: { available: boolean; reason: string | null }
    /** A história ainda não existe: começar pede uma ideia ou um material. */
    needsStory: boolean
    stages: OneShotStageDto[]
    sessions: OneShotSessionDto[]
    /** Capítulos no plano. Com um só, o nome dele não aparece nas sessões. */
    chapters: number
    scriptReady: boolean
    tableReady: boolean
    /** Nulo: há trabalho em curso e nada a decidir. */
    next: OneShotAction | null
    run: OneShotRunDto | null
}

export interface OneShotEstimateDto {
    /** Nula: não há o que preparar. */
    step: OneShotStep | null
    /** Só da próxima etapa. Nulo: sem preço conhecido. */
    usd: number | null
    /** Parte da etapa não tem preço conhecido. */
    partial: boolean
    /** O que só dá para estimar depois que ela terminar. */
    later: OneShotStep[]
}
