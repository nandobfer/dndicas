import { CHAPTER_LIMITS } from "../chapters/constants"
import { sizeOf } from "../chapters/sessions"
import { durationText } from "../chapters/view"
import { SESSION_SIZE_LABELS } from "../plan/constants"
import type { CampaignDefaults } from "./schema"

/**
 * Tempo de jogo da one-shot (DND-169): quanto existe, quanto a proposta usa e o que fazer quando não cabe. A IA só estima os minutos de
 * cada parte; toda conta sai daqui, igual no servidor e na tela. Módulo puro.
 */

/** Nulo é "não sei": nenhum valor comum entra no lugar. */
export type PlayTime = Pick<CampaignDefaults, "sessions" | "minutes">
export const samePlayTime = (a: PlayTime, b: PlayTime) => a.sessions === b.sessions && a.minutes === b.minutes

/** Parte de cada sessão que fica livre: conversa, regras e desvios (decisão D2). */
const SLACK = 0.1
export const slackOf = (minutes: number) => Math.max(5, Math.round((minutes * SLACK) / 5) * 5)

export interface PlayBudget extends PlayTime {
    /** Folga de uma sessão. */
    slack: number | null
    /** O que cabe em uma sessão, já sem a folga. */
    session: number | null
    /** O que cabe em todas. Nulo quando falta a duração ou o número de sessões. */
    total: number | null
}
export function budgetOf({ sessions, minutes }: PlayTime): PlayBudget {
    const slack = minutes === null ? null : slackOf(minutes)
    const session = minutes === null ? null : minutes - slack!
    return { sessions, minutes, slack, session, total: session === null || sessions === null ? null : session * sessions }
}

export interface TimedPart {
    id: string
    title: string
    /** Nulo: ninguém estimou ainda. */
    minutes: number | null
    /** Essencial. O resto entra se der tempo e não conta como excedente. */
    required: boolean
}

/** `over`: o essencial passa do que cabe. `spare`: sobra boa parte do tempo. `incomplete`: falta estimar algo. `unknown`: falta a duração ou o número de sessões. */
export const FITS = ["fits", "over", "spare", "incomplete", "unknown"] as const
export type Fit = (typeof FITS)[number]
export interface FitResult {
    fit: Fit
    required: number
    optional: number
    /** Minutos do essencial além do que cabe. */
    over: number
    /** Minutos sem uso, contando o que entra se der tempo. */
    left: number
    /** Partes sem estimativa. */
    missing: string[]
}
/** Abaixo desta parte do tempo, a aventura acaba cedo demais. */
const SPARE = 0.75

export function fitOf(parts: readonly TimedPart[], total: number | null): FitResult {
    const sum = (rows: readonly TimedPart[]) => rows.reduce((all, part) => all + (part.minutes ?? 0), 0)
    const required = sum(parts.filter((part) => part.required))
    const optional = sum(parts.filter((part) => !part.required))
    const missing = parts.filter((part) => part.minutes === null).map((part) => part.id)
    const over = total === null ? 0 : Math.max(0, required - total)
    const left = total === null ? 0 : Math.max(0, total - required - optional)
    // O que já passa continua passando quando o resto for estimado.
    const fit: Fit = total === null ? "unknown" : over ? "over" : missing.length || !parts.length ? "incomplete" : required + optional < total * SPARE ? "spare" : "fits"
    return { fit, required, optional, over, left, missing }
}

/** Mais sessões sugeridas do que isto já não é uma one-shot. */
const MOST_SESSIONS = 6
const STEP = 30
/** Outros tempos de jogo em que o essencial cabe: mais sessões iguais ou a mesma quantidade, mais longas. Nada é aplicado sozinho. */
export function timeOptions(time: PlayTime, required: number): { sessions: number; minutes: number }[] {
    const { sessions, minutes } = time
    if (sessions === null || minutes === null) return []
    const fits = (count: number, each: number) => budgetOf({ sessions: count, minutes: each }).total! >= required
    if (fits(sessions, minutes)) return []
    const options: { sessions: number; minutes: number }[] = []
    for (let count = sessions + 1; count <= Math.max(MOST_SESSIONS, sessions + 1); count++) {
        if (!fits(count, minutes)) continue
        options.push({ sessions: count, minutes })
        break
    }
    for (let each = (Math.floor(minutes / STEP) + 1) * STEP; each <= CHAPTER_LIMITS.minutes.max; each += STEP) {
        if (!fits(sessions, each)) continue
        options.push({ sessions, minutes: each })
        break
    }
    return options
}

/**
 * O que cabe a um capítulo: as sessões que os outros não ocupam, dividido entre os que ainda não foram preparados, contando ele. O
 * essencial dos outros (`used.minutes`) só reduz isso quando passa das sessões deles ou quando a noite é a mesma: o que sobra numa sessão
 * de outro capítulo não estica as deste.
 */
export function chapterTime(time: PlayTime, used: { minutes: number; sessions: number }, waiting: number): PlayBudget {
    const { total, session, sessions, minutes, slack } = budgetOf(time)
    const share = Math.max(1, waiting)
    if (total === null || session === null) return { sessions: sessions === null ? null : Math.max(1, Math.round((sessions - used.sessions) / share)), minutes, slack, session, total: null }
    const nights = sessions! - used.sessions
    const free = nights >= 1 ? Math.min(total - used.minutes, nights * session) : total - used.minutes
    const left = Math.max(0, Math.floor(free / share / 5) * 5)
    return { sessions: Math.max(1, Math.round(left / session)), minutes, slack, session, total: left }
}

/** "1 sessão de 4h". Nulo quando falta qualquer dos dois. */
export function timeText({ sessions, minutes }: PlayTime): string | null {
    return sessions === null || minutes === null ? null : `${sessions} ${sessions === 1 ? "sessão" : "sessões"} de ${durationText(minutes)}`
}
/** O que dizer quando não dá para comparar. */
export function unknownText({ sessions, minutes }: PlayTime): string {
    const what = sessions === null && minutes === null ? "quantas sessões e quanto dura cada uma" : sessions === null ? "quantas sessões" : "quanto dura cada sessão"
    return `Não dá para saber se cabe: diga ${what}.`
}
/** Sem o tempo de jogo, só o tamanho aparece: um número pareceria comparável com algo que o mestre não disse. */
export const partTime = (minutes: number | null, known: boolean) => (minutes === null ? "Sem estimativa" : known ? durationText(minutes) : SESSION_SIZE_LABELS[sizeOf(minutes)])
