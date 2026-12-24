import type { Clock, StoryMove, TimeSpan, TimeTrigger } from "./types"

/** Contas dos relógios (DND-141): quanto tempo passou, quantas vezes um gatilho venceu e onde o relógio está. Módulo puro. */

export const elapsed = (spans: readonly Pick<TimeSpan, "hours">[]) => spans.reduce((sum, span) => sum + (span.hours ?? 0), 0)
export const inOrder = (spans: readonly TimeSpan[]) => [...spans].sort((a, b) => a.order - b.order)
/** Onde cada trecho começa e termina. */
export function walk(spans: readonly TimeSpan[]) {
    let at = 0
    return inOrder(spans).map((span) => ({ span, from: at, to: (at += span.hours ?? 0) }))
}
type Counting = Pick<TimeTrigger, "since" | "at">
/** O que o gatilho vê passar: nada de antes dele, nem o tempo de uma partida antiga registrado só agora. */
const counted = ({ since, at }: Counting, spans: readonly TimeSpan[]) => walk(spans).filter(({ span }) => span.order > since && (span.playedAt === null || span.playedAt >= at))
export const seenBy = (trigger: Counting, spans: readonly TimeSpan[]) => counted(trigger, spans).reduce((sum, { from, to }) => sum + to - from, 0)
export const dueUnits = (trigger: Counting & Pick<TimeTrigger, "every">, spans: readonly TimeSpan[]) => Math.floor(seenBy(trigger, spans) / trigger.every)
/** A hora da história em que a n-ésima vez venceu. */
export function unitAt(trigger: Counting & Pick<TimeTrigger, "every">, spans: readonly TimeSpan[], unit: number): number {
    let rest = unit * trigger.every
    for (const { from, to } of counted(trigger, spans)) {
        if (rest <= to - from) return from + rest
        rest -= to - from
    }
    return elapsed(spans)
}

/** Algo que mexe no relógio, na ordem em que aconteceu na história. */
export interface ClockEvent {
    key: string
    at: number
    rank: number
    order: number
    delta: number
    /** Decisão já tomada. As outras só contam se mudarem algo. */
    decided: boolean
    /** A decisão, quando já tomada. */
    moveId?: string
}
const RANKS: Partial<Record<StoryMove["source"], number>> = { time: 0, fact: 1, clock: 2, deadline: 3 }
export const rankOf = (source: StoryMove["source"]) => RANKS[source] ?? 4
export const decidedEvents = (clock: Pick<Clock, "id">, moves: readonly StoryMove[]): ClockEvent[] =>
    moves.flatMap((move) => (move.active && move.verdict === "accepted" && move.clockId === clock.id && move.source !== "revert" ? [{ key: move.key, at: move.at, rank: rankOf(move.source), order: move.unit ?? move.createdAt, delta: move.delta, decided: true, moveId: move.id }] : []))

export const byStory = (a: ClockEvent, b: ClockEvent) => a.at - b.at || a.rank - b.rank || a.order - b.order || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)

export interface ClockRun {
    value: number
    /** Quando completou e continua completo. */
    completedAt: number | null
    steps: Map<string, { from: number; to: number; at: number }>
}
/**
 * Percorre os eventos em ordem de data, sem passar do limite. Depois de completo, só uma decisão do mestre ainda mexe nele: por isso a
 * conclusão é proposta uma vez só.
 */
export function runClock({ segments }: Pick<Clock, "segments">, events: readonly ClockEvent[]): ClockRun {
    let value = 0
    let completedAt: number | null = null
    const steps: ClockRun["steps"] = new Map()
    for (const event of [...events].sort(byStory)) {
        const to = Math.min(segments, Math.max(0, value + event.delta))
        if (!event.decided && (value === segments || to === value)) continue
        steps.set(event.key, { from: value, to, at: event.at })
        if (to === segments && value < segments) completedAt = event.at
        else if (to < segments) completedAt = null
        value = to
    }
    return { value, completedAt, steps }
}
export const clockState = (clock: Pick<Clock, "id" | "segments">, moves: readonly StoryMove[]) => runClock(clock, decidedEvents(clock, moves))
