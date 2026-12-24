import { nameKey } from "../journal/aliases"
import { PLAY_WHEN_TEXT, type PlayWhen } from "../play/when"

/**
 * Datas e ordem das sessões reconstruídas (DND-145). A IA só aponta o texto que fala da data; quem o lê é este módulo, para que
 * uma data nunca seja inventada. Módulo puro.
 */
const DAY = 86_400_000
const MONTHS = ["janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"]
/** No hemisfério sul, o verão de um ano é o de janeiro. */
const SEASONS: Record<string, number> = { verao: 0, outono: 3, inverno: 6, primavera: 9 }
const PARTS: Record<string, number> = { inicio: 1, comeco: 1, metade: 5, meados: 5, meio: 5, fim: 10, final: 10 }
const monthOf = (word: string) => MONTHS.findIndex((month) => month === word || (word.length >= 3 && month.startsWith(word)))
/** Meio-dia no Brasil: o dia mostrado é o mesmo em qualquer fuso do país. */
const instant = (year: number, month: number, day: number) => Date.UTC(year, month, day, 15)
const YEAR = "((?:19[89]|20\\d)\\d)"

export interface ReadDate {
    when: PlayWhen
    at: number | null
    /** Quanto o instante pode errar para cada lado: "2024" cobre o ano inteiro. */
    slack: number
}
const unknown = (text: string): ReadDate => ({ when: { precision: "unknown", text }, at: null, slack: 0 })

/** Data dita num texto. Sem ano, ou no futuro, continua desconhecida, com o texto guardado. */
export function readDate(value: string, now: number): ReadDate {
    const text = value.replace(/\s+/g, " ").trim().slice(0, PLAY_WHEN_TEXT)
    const plain = nameKey(text)
    const day = (year: number, month: number, date: number): ReadDate => {
        const at = instant(year, month, date)
        const real = new Date(at)
        return real.getUTCMonth() !== month || real.getUTCDate() !== date || at > now + DAY ? unknown(text) : { when: { precision: "day", text }, at: Math.min(at, now), slack: 0 }
    }
    const about = (year: number, month: number, days: number): ReadDate => {
        const at = instant(year, month, 15)
        // O mês ou o ano de agora pode não ter chegado ao meio; o que ainda não começou não foi jogado.
        if (at - days * DAY > now) return unknown(text)
        return { when: { precision: "approximate", text }, at: Math.min(at, now), slack: days * DAY }
    }
    const found = (pattern: string) => new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, "u").exec(plain)
    const iso = found(`${YEAR}-(\\d{1,2})-(\\d{1,2})`)
    if (iso) return day(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]))
    const slashed = found(`(\\d{1,2})[/.-](\\d{1,2})[/.-](${YEAR}|\\d{2})`)
    if (slashed) return day(slashed[3]!.length === 2 ? 2000 + Number(slashed[3]) : Number(slashed[3]), Number(slashed[2]) - 1, Number(slashed[1]))
    const written = found(`(\\d{1,2})[ºo°]? (?:de )?(\\p{L}+) (?:de )?${YEAR}`)
    if (written && monthOf(written[2]!) >= 0) return day(Number(written[3]), monthOf(written[2]!), Number(written[1]))
    const numbered = found(`(0?[1-9]|1[0-2])/${YEAR}`)
    if (numbered) return about(Number(numbered[2]), Number(numbered[1]) - 1, 16)
    const named = found(`(\\p{L}+) (?:de |do ano de )?${YEAR}`)
    if (named) {
        const [, word = "", year] = named
        const exact = monthOf(word)
        const part = SEASONS[word] ?? PARTS[word]
        return about(Number(year), exact >= 0 ? exact : (part ?? 6), exact >= 0 ? 16 : part === undefined ? 200 : 75)
    }
    const year = found(YEAR)
    return year ? about(Number(year[1]), 6, 200) : unknown(text)
}

/** Mês em que cada época do ano é lida, para escrevê-la de volta. */
const SEASON_LABELS: Record<number, string> = { 0: "verão", 1: "início", 3: "outono", 5: "meados", 6: "inverno", 9: "primavera", 10: "fim" }
/** Só a data que foi entendida no texto, escrita de um jeito que `readDate` lê igual: o resto do texto não vai junto. */
export function bareWhen({ precision, text }: PlayWhen): PlayWhen {
    const { at, slack } = readDate(text, Infinity)
    if (precision === "unknown" || at === null) return { precision: "unknown", text: "" }
    const date = new Date(at)
    const year = date.getUTCFullYear()
    if (precision === "day") return { precision, text: date.toLocaleDateString("pt-BR", { timeZone: "UTC" }) }
    const part = slack === 16 * DAY ? date.toLocaleDateString("pt-BR", { month: "long", timeZone: "UTC" }) : slack === 75 * DAY ? SEASON_LABELS[date.getUTCMonth()] : undefined
    return { precision, text: part ? `${part} de ${year}` : String(year) }
}

/** `fixed`: a partida existe ou o dia é certo. */
export interface Placed {
    at: number | null
    fixed: boolean
    slack?: number
}

/**
 * Instante de cada sessão na ordem dada, sempre crescente e nunca no futuro. O que é certo não se move; o resto cabe entre os vizinhos.
 * `off`: a data da fonte não cabe na ordem.
 */
export function placeSessions(rows: readonly Placed[], now: number): { at: number; off: boolean }[] {
    const out = rows.map(({ at, fixed }) => ({ at: fixed ? at : null, off: false }))
    // Data aproximada só vale entre as certas que a cercam, e depois da aproximada anterior.
    let last = -Infinity
    rows.forEach((row, i) => {
        if (row.fixed && row.at !== null) {
            if (row.at < last) out[i]!.off = true
            last = Math.max(last, row.at)
            return
        }
        if (row.at === null) return
        const next = rows.slice(i + 1).find((other) => other.fixed && other.at !== null)?.at ?? Infinity
        const slack = row.slack ?? 0
        if (row.at > last && row.at < next) {
            out[i]!.at = row.at
            last = row.at
        } else out[i]!.off = row.at + slack < last || row.at - slack > next
    })
    for (let i = 0; i < out.length; i++) {
        if (out[i]!.at !== null) continue
        let end = i
        while (end < out.length && out[end]!.at === null) end++
        const [before, after] = [out[i - 1]?.at ?? null, out[end]?.at ?? null]
        const count = end - i
        for (let step = 1; step <= count; step++) {
            const slot = out[i + step - 1]!
            if (before !== null && after !== null && after > before) slot.at = before + Math.floor(((after - before) * step) / (count + 1))
            else if (after !== null) slot.at = after - (count + 1 - step) * DAY
            else if (before !== null) slot.at = Math.min(before + step * DAY, before + Math.floor((Math.max(now - before, count + 1) * step) / (count + 1)))
            else slot.at = now - (count + 1 - step) * DAY
        }
        i = end
    }
    return out.map(({ at, off }) => ({ at: at!, off }))
}

/** A ordem proposta com as datas certas no lugar: entre si, elas mandam; as outras ficam ao lado de quem já estavam. */
export function orderSessions<T extends Placed>(rows: readonly T[]): T[] {
    const slots = rows.flatMap((row, i) => (row.fixed && row.at !== null ? [i] : []))
    const sorted = slots.map((i) => rows[i]!).sort((a, b) => a.at! - b.at!)
    const out = [...rows]
    slots.forEach((slot, i) => (out[slot] = sorted[i]!))
    return out
}
