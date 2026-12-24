import { hoursOf, daysIn, weekdayOf, type CalendarDate, type StoryCalendar } from "./calendar"
import { HOURS_IN_DAY, SPAN_KIND_LABELS, type Certainty } from "./constants"
import type { ArcsDto } from "./dto"

/** O que o calendário desenha (DND-141). Módulo puro. */
export interface AgendaItem {
    id: string
    kind: "span" | "date" | "deadline" | "completed"
    title: string
    from: number
    to: number
    certainty: Certainty
    /** O arco do relógio, para a cor. */
    arcId: string | null
    /** A entrada do diário e o item do plano ligados. */
    entryId: string | null
    nodeId: string | null
}
type Told = Pick<ArcsDto, "spans" | "dates" | "clocks" | "plays">

export const spanTitle = (span: Pick<ArcsDto["spans"][number], "title" | "kind" | "playId">, plays: ArcsDto["plays"]) => span.title || plays.find((play) => play.id === span.playId)?.title || SPAN_KIND_LABELS[span.kind]

/** Tudo o que tem data. Um período sem duração não tem onde ser desenhado. */
export function agendaOf({ spans, dates, clocks, plays }: Told): AgendaItem[] {
    return [
        ...spans.flatMap((span): AgendaItem[] => (span.hours === null ? [] : [{ id: span.id, kind: "span", title: spanTitle(span, plays), from: span.from, to: span.to, certainty: span.certainty, arcId: null, entryId: span.entryId, nodeId: null }])),
        ...dates.flatMap((date): AgendaItem[] => (date.start === null ? [] : [{ id: date.id, kind: "date", title: date.title, from: date.start, to: date.end ?? date.start, certainty: date.certainty, arcId: null, entryId: date.entryId, nodeId: date.nodeId }])),
        ...clocks.flatMap((clock): AgendaItem[] => {
            const item = { title: clock.title, certainty: "exact" as const, arcId: clock.arcId, entryId: null, nodeId: null }
            return [
                ...(clock.deadline === null || clock.completedAt !== null ? [] : [{ ...item, id: `${clock.id}:deadline`, kind: "deadline" as const, from: clock.deadline, to: clock.deadline }]),
                ...(clock.completedAt === null ? [] : [{ ...item, id: `${clock.id}:completed`, kind: "completed" as const, from: clock.completedAt, to: clock.completedAt }]),
            ]
        }),
    ].sort((a, b) => a.from - b.from || a.to - b.to)
}

export interface MonthDay {
    day: number
    from: number
    items: AgendaItem[]
    /** A história está neste dia. */
    now: boolean
}
/** Os dias de um mês. `lead`: quantas casas vazias antes do primeiro. Um trecho que acaba à meia-noite não entra no dia seguinte. */
export function monthOf(calendar: StoryCalendar, { year, period }: Pick<CalendarDate, "year" | "period">, items: readonly AgendaItem[], now: number): { lead: number; days: MonthDay[] } {
    const first = hoursOf(calendar, { year, period, day: 1 })
    const days = Array.from({ length: daysIn(calendar, year, period) }, (_, i): MonthDay => {
        const from = first + i * HOURS_IN_DAY
        const to = from + HOURS_IN_DAY
        return { day: i + 1, from, items: items.filter((item) => item.from < to && (item.to > from || (item.to === item.from && item.from >= from))), now: now >= from && now < to }
    })
    return { lead: weekdayOf(calendar, { year, period, day: 1 }) ?? 0, days }
}
