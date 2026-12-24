import { HOURS_IN_DAY, type Certainty } from "./constants"

/**
 * Calendário do mundo (DND-141). Todo momento é um número inteiro de horas desde o começo da campanha: 0 é a data inicial, e antes dela é
 * negativo. Trocar o calendário só muda como as horas são escritas. Módulo puro: tela e servidor.
 */
export interface CalendarPeriod {
    name: string
    days: number
    /** Dias fora de mês, como um festival entre dois meses. Não têm dia da semana. */
    loose: boolean
}
/** O ano bissexto dá um dia a mais ao período. `except` e `unless` fazem a regra gregoriana (100 e 400). */
export interface CalendarLeap {
    every: number
    except: number | null
    unless: number | null
    period: number
}
export interface CalendarDate {
    year: number
    period: number
    day: number
}
export interface StoryCalendar {
    name: string
    era: string
    periods: CalendarPeriod[]
    weekdays: string[]
    leap: CalendarLeap | null
    /** A data da hora 0. `weekday`: o dia da semana dela, quando há semana. */
    start: CalendarDate & { hour: number; weekday: number }
}

const mod = (value: number, by: number) => ((value % by) + by) % by
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)
const lcm = (a: number, b: number) => (a / gcd(a, b)) * b

export function isLeap({ leap }: Pick<StoryCalendar, "leap">, year: number): boolean {
    if (!leap || mod(year, leap.every) !== 0) return false
    if (!leap.except || mod(year, leap.except) !== 0) return true
    return Boolean(leap.unless) && mod(year, leap.unless!) === 0
}
export const daysIn = (calendar: StoryCalendar, year: number, period: number) => calendar.periods[period]!.days + (calendar.leap?.period === period && isLeap(calendar, year) ? 1 : 0)

/** Quantos anos bissextos há antes de `year`, a contar do ano 1. */
function leapsBefore({ leap }: Pick<StoryCalendar, "leap">, year: number): number {
    if (!leap) return 0
    const count = (every: number) => Math.floor((year - 1) / every)
    const { every, except, unless } = leap
    if (!except) return count(every)
    const skipped = lcm(every, except)
    return count(every) - count(skipped) + (unless ? count(lcm(skipped, unless)) : 0)
}

type Counted = (period: CalendarPeriod) => boolean
const every: Counted = () => true
const regular: Counted = (period) => !period.loose
const yearLength = ({ periods }: StoryCalendar, counted: Counted) => periods.reduce((sum, period) => sum + (counted(period) ? period.days : 0), 0)

/** Dias, contados desde o começo do ano 1, antes desta data. */
function daysBefore(calendar: StoryCalendar, { year, period, day }: CalendarDate, counted: Counted = every): number {
    const { leap, periods } = calendar
    let days = (year - 1) * yearLength(calendar, counted) + (leap && counted(periods[leap.period]!) ? leapsBefore(calendar, year) : 0)
    for (let i = 0; i < period; i++) if (counted(periods[i]!)) days += daysIn(calendar, year, i)
    return days + (counted(periods[period]!) ? day - 1 : 0)
}

const startHour = (calendar: StoryCalendar) => daysBefore(calendar, calendar.start) * HOURS_IN_DAY + calendar.start.hour

/** `weekday` nulo: dia fora de mês ou calendário sem semana. */
export type StoryMoment = CalendarDate & { hour: number; weekday: number | null }

export function weekdayOf(calendar: StoryCalendar, date: CalendarDate): number | null {
    const { weekdays, periods, start } = calendar
    if (!weekdays.length || periods[date.period]!.loose) return null
    return mod(start.weekday + daysBefore(calendar, date, regular) - daysBefore(calendar, start, regular), weekdays.length)
}

/** A data de uma hora da história. */
export function momentOf(calendar: StoryCalendar, hours: number): StoryMoment {
    const absolute = startHour(calendar) + hours
    const days = Math.floor(absolute / HOURS_IN_DAY)
    // Estimativa pelo ano médio, corrigida para o ano que contém o dia.
    let year = Math.floor(days / (yearLength(calendar, every) + (calendar.leap ? 1 / calendar.leap.every : 0))) + 1
    const first = (value: number) => daysBefore(calendar, { year: value, period: 0, day: 1 })
    while (first(year) > days) year--
    while (first(year + 1) <= days) year++
    let rest = days - first(year)
    let period = 0
    while (rest >= daysIn(calendar, year, period)) rest -= daysIn(calendar, year, period++)
    const date = { year, period, day: rest + 1 }
    return { ...date, hour: mod(absolute, HOURS_IN_DAY), weekday: weekdayOf(calendar, date) }
}

/** A hora da história em que uma data começa, ou a hora indicada dentro dela. */
export const hoursOf = (calendar: StoryCalendar, date: CalendarDate, hour = 0) => daysBefore(calendar, date) * HOURS_IN_DAY + hour - startHour(calendar)

export const isDate = (calendar: StoryCalendar, { year, period, day }: CalendarDate) => Number.isInteger(year) && Boolean(calendar.periods[period]) && day >= 1 && day <= daysIn(calendar, year, period)

/** O mês (ou período) vizinho, mudando de ano nas pontas. */
export function stepPeriod({ periods }: StoryCalendar, { year, period }: Pick<CalendarDate, "year" | "period">, by: 1 | -1) {
    const next = period + by
    if (next < 0) return { year: year - 1, period: periods.length - 1 }
    return next >= periods.length ? { year: year + 1, period: 0 } : { year, period: next }
}

/** "12 de Marte de 1492 EV", "Festival do Inverno de 1492 EV", "2º dia de Alto Verão de 1492 EV". */
export function dateText(calendar: StoryCalendar, hours: number, { weekday = false, hour = false, year = true }: { weekday?: boolean; hour?: boolean; year?: boolean } = {}): string {
    const at = momentOf(calendar, hours)
    const { name, loose, days } = calendar.periods[at.period]!
    const day = !loose ? `${at.day} de ${name}` : days === 1 && at.day === 1 ? name : `${at.day}º dia de ${name}`
    return [day + (year ? ` de ${[at.year, calendar.era].filter(Boolean).join(" ")}` : ""), weekday && at.weekday !== null && calendar.weekdays[at.weekday], hour && `${at.hour}h`].filter(Boolean).join(", ")
}

const plural = (count: number, one: string, many: string) => `${count.toLocaleString("pt-BR")} ${count === 1 ? one : many}`
/** "4 dias", "8 horas", "2 dias e 6 horas". */
export function durationText(hours: number): string {
    const whole = Math.abs(hours)
    const [days, rest] = [Math.floor(whole / HOURS_IN_DAY), whole % HOURS_IN_DAY]
    return [days && plural(days, "dia", "dias"), (rest || !days) && plural(rest, "hora", "horas")].filter(Boolean).join(" e ")
}
/** Sem calendário, o tempo é contado do começo da campanha: "4 dias depois do começo". */
export function storyDate(calendar: StoryCalendar | null, hours: number): string {
    if (calendar) return dateText(calendar, hours)
    return hours === 0 ? "começo da campanha" : `${durationText(hours)} ${hours > 0 ? "depois" : "antes"} do começo`
}
/** Um dia só, um intervalo ou uma data incerta. */
export function certainDate(calendar: StoryCalendar | null, start: number | null, end: number | null, certainty: Certainty): string {
    if (start === null || certainty === "unknown") return "data desconhecida"
    const from = storyDate(calendar, start)
    const to = end === null ? from : storyDate(calendar, end)
    const text = from === to ? from : `${from} até ${to}`
    return certainty === "approximate" ? `por volta de ${text}` : text
}

const months = (names: readonly string[], days: (i: number) => number): CalendarPeriod[] => names.map((name, i) => ({ name, days: days(i), loose: false }))
const GREGORIAN = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"]
const LENGTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
const WEEK = ["Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado"]
const START = { year: 1, period: 0, day: 1, hour: 8, weekday: 0 }

export const CALENDAR_PRESETS: { id: "simples" | "gregoriano" | "branco"; label: string; hint: string; calendar: StoryCalendar }[] = [
    {
        id: "simples",
        label: "12 meses de 30 dias",
        hint: "Fácil de contar: todo mês é igual.",
        calendar: { name: "Calendário do mundo", era: "", periods: months(Array.from({ length: 12 }, (_, i) => `Mês ${i + 1}`), () => 30), weekdays: WEEK, leap: null, start: START },
    },
    {
        id: "gregoriano",
        label: "Gregoriano",
        hint: "O nosso, com anos bissextos.",
        calendar: { name: "Calendário gregoriano", era: "", periods: months(GREGORIAN, (i) => LENGTHS[i]!), weekdays: WEEK, leap: { every: 4, except: 100, unless: 400, period: 1 }, start: { ...START, year: 2000, weekday: 6 } },
    },
    { id: "branco", label: "Em branco", hint: "Você escreve os meses e a semana.", calendar: { name: "", era: "", periods: months(["Primeiro mês"], () => 30), weekdays: [], leap: null, start: START } },
]
