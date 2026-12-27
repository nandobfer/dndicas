import type { RouteKey } from "../session-routes/constants"
import type { ReadyKind, ReadyLevel, ReadyState, RunState, StepResult, StepState } from "./constants"

/** O que a conferência mostra (DND-138). Só o mestre lê. */
export interface ReadyItemDto {
    key: string
    kind: ReadyKind
    name: string
    /** Cenas do roteiro em que aparece; vazio, é da sessão. */
    sceneIds: string[]
    state: ReadyState
    detail: string
    /** Itens que seguram este, pela chave. Só em `blocked`, e nunca vazio nele. */
    causes: string[]
    /** Está pronto, e o mestre pode rever se quiser. Nunca é pendência. */
    optional: string | null
    /** Impressão do que está na tela: conferir a devolve. */
    stamp: string
    /** O roteiro mudou, e o mestre pode dizer que isto continua valendo. */
    canCheck: boolean
    /** "Preparar tudo" sabe fazer algo por este item. */
    canPrepare: boolean
    /** O que abrir para resolver: participante, cena, bloco do encontro ou entrada do diário. */
    target: string | null
    /** Rascunho do Battlemaps que espera a aprovação do mestre. */
    draft: string | null
    /** Só aparece em cenas que o caminho em uso não tem (DND-175): não é pendência. */
    out: boolean
}
export interface ReadyStepDto {
    key: string
    name: string
    state: StepState
    note: string
    /** Nulo: ainda não terminou. */
    result: StepResult | null
}
export interface ReadyRunDto {
    id: string
    level: ReadyLevel
    state: RunState
    limitUsd: number | null
    /** Previsto do que já começou. Nulo: há algo sem preço conhecido. */
    usd: number | null
    steps: ReadyStepDto[]
    startedAt: string
}
export interface ReadyDto {
    campaignId: string
    sessionId: string
    title: string
    canEdit: boolean
    /** A sessão já aconteceu ou está acontecendo: só leitura. */
    lived: boolean
    /** O caminho de duração em uso; nulo, o roteiro como ele é. */
    route: RouteKey | null
    scenes: { id: string; title: string; played: boolean; out: boolean }[]
    items: ReadyItemDto[]
    run: ReadyRunDto | null
}
export interface ReadyEstimateDto {
    /** Quantos recursos a rodada pediria, com ou sem custo. Zero: não há o que começar. */
    pending: number
    parts: { key: "script" | "sheets" | "images" | "search" | "maps" | "documents"; label: string; count: number; usd: number | null }[]
    /** Soma do que tem preço. */
    usd: number
    /** Há algo sem estimativa. */
    partial: boolean
    /** Sem roteiro, ainda não dá para saber o resto. */
    unknownRest: boolean
}
