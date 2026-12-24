import type { ArcOutcome, Certainty, SpanKind } from "./constants"

/** O que as regras dos relógios leem (DND-141). Módulo puro: tela e servidor. */

/** Um pedaço de tempo que passou na história. `hours` nulo: passou, mas ninguém disse quanto, e nada se move até a resposta. */
export interface TimeSpan {
    id: string
    kind: SpanKind
    title: string
    hours: number | null
    certainty: Certainty
    note: string
    playId: string | null
    /** Quando a partida ligada terminou, no nosso mundo. */
    playedAt: number | null
    entryId: string | null
    routeId: string | null
    /** Só cresce: diz a ordem dos trechos e quais vieram depois de um gatilho. */
    order: number
    revision: number
    updatedAt: number
}

export interface StoryDate {
    id: string
    title: string
    start: number | null
    end: number | null
    certainty: Certainty
    note: string
    entryId: string | null
    nodeId: string | null
    revision: number
}

export type TimeTrigger = { id: string; kind: "time"; every: number; step: number; /** Só contam os trechos depois deste e as partidas depois de `at`. */ since: number; at: number }
export type FactTrigger = { id: string; kind: "fact"; text: string; step: number; /** Os fatos que já tinham acontecido quando o gatilho nasceu. */ known: string[] }
export type ClockTrigger = { id: string; kind: "clock"; clockId: string; step: number }
export type Trigger = TimeTrigger | FactTrigger | ClockTrigger

export interface Clock {
    id: string
    arcId: string | null
    title: string
    note: string
    segments: number
    effect: string
    /** Hora da história. */
    deadline: number | null
    triggers: Trigger[]
    revision: number
    createdAt: number
}

export const MOVE_SOURCES = ["time", "fact", "clock", "deadline", "manual", "revert", "reading", "step", "arc"] as const
export type MoveSource = (typeof MOVE_SOURCES)[number]
export const VERDICTS = ["accepted", "dismissed", "postponed"] as const
export type MoveVerdict = (typeof VERDICTS)[number]

/** Uma decisão do mestre. Cada proposta tem uma chave, e cada chave só tem uma decisão valendo: repetir nunca avança em dobro. */
export interface StoryMove {
    id: string
    key: string
    source: MoveSource
    verdict: MoveVerdict
    clockId: string | null
    arcId: string | null
    stepId: string | null
    triggerId: string | null
    unit: number | null
    factId: string | null
    delta: number
    at: number
    /** Adiada até esta hora da história. */
    until: number | null
    note: string
    /** A entrada do diário que conta o que mudou. */
    entryId: string | null
    outcome: ArcOutcome | null
    createdAt: number
    /** Falso: desfeita ou corrigida. Fica só no histórico. */
    active: boolean
}

export type Confidence = "sure" | "likely" | "unsure"
/** A IA achou que um fato atende a um gatilho. */
export interface TriggerReading {
    clockId: string
    triggerId: string
    factId: string
    quote: string
    why: string
    confidence: Confidence
}
/** A IA leu quanto tempo passou numa sessão. */
export interface TimeReading {
    playId: string
    hours: number | null
    certainty: Certainty
    factId: string | null
    quote: string
    why: string
    confidence: Confidence
    createdAt: number
}
export interface HappenedFact {
    id: string
    title: string
    createdAt: number
    revision: number
}
export interface StoryPlay {
    id: string
    title: string
    startedAt: number
}

export interface StoryInput {
    clocks: readonly Clock[]
    spans: readonly TimeSpan[]
    dates: readonly StoryDate[]
    moves: readonly StoryMove[]
    facts: ReadonlyMap<string, HappenedFact>
    plays: readonly StoryPlay[]
    /** `unmatched`: o texto do fato mudou, já foi relido e não atende mais ao gatilho que moveu o relógio. Uma releitura pendente não entra aqui. */
    readings: { triggers: readonly TriggerReading[]; times: readonly TimeReading[]; unmatched: readonly Pick<TriggerReading, "triggerId" | "factId">[] }
}

export type ProposalKind = "move" | "deadline" | "revert" | "time"
export interface Proposal {
    key: string
    kind: ProposalKind
    source: MoveSource
    clockId: string | null
    arcId: string | null
    triggerId: string | null
    unit: number | null
    factId: string | null
    /** O movimento que a correção tira. */
    moveId: string | null
    delta: number
    at: number
    /** Segmentos preenchidos antes e depois de aceitar só esta. Várias juntas: `outcomeOf`. */
    from: number
    to: number
    completes: boolean
    /** A conta ou o motivo, por extenso. */
    why: string
    quote: string
    confidence: Confidence | null
    /** Só no tempo de uma sessão. `hours` nulo: o texto não diz quanto. */
    playId: string | null
    hours: number | null
    current: number | null
    certainty: Certainty
    /** O que mais muda se for aceita. */
    effects: string[]
}
