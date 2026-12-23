/**
 * Vínculos num texto do diário (DND-128): acha as citações que ainda não são links e as troca só onde o texto continua igual.
 * Módulo puro, usado pelo servidor (o que sugerir) e pela tela (aplicar no texto de agora).
 */

/** Links, imagens, código, endereços e marcadores de bloco: nada aqui dentro vira link. */
const PROTECTED = /```[\s\S]*?(?:```|$)|`[^`\n]*`|!?\[(?:[^[\]\\]|\\.|\[[^\]]*\])*\](?:\([^)\n]*\)|\[[^\]\n]*\])?|<[^>\n]+>|https?:\/\/\S+/g

const inWord = (char: string | undefined) => char !== undefined && /[\p{L}\p{N}]/u.test(char)

export interface Span {
    start: number
    end: number
}
/** Citações literais, em palavra inteira e fora de links. */
export function occurrences(text: string, name: string): Span[] {
    if (!name.trim()) return []
    const blocked = [...text.matchAll(PROTECTED)].map((match) => ({ start: match.index, end: match.index + match[0].length }))
    const found: Span[] = []
    for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + name.length)) {
        const end = at + name.length
        if (inWord(text[at - 1]) || inWord(text[end]) || blocked.some((range) => at < range.end && end > range.start)) continue
        found.push({ start: at, end })
    }
    return found
}

/** Uma citação dentro do texto analisado, com o que vem antes e depois dela. */
export interface Place {
    start: number
    before: string
    after: string
}
const AROUND = 60
export const placesOf = (text: string, name: string): Place[] => occurrences(text, name).map(({ start, end }) => ({ start, before: text.slice(Math.max(0, start - AROUND), start), after: text.slice(end, end + AROUND) }))

/** Início do trecho em `text`, se ele aparece uma vez só. */
const only = (text: string, piece: string) => {
    const at = text.indexOf(piece)
    return at >= 0 && at === text.lastIndexOf(piece) ? at : null
}
/** O que foi analisado: a parte enviada e o texto inteiro daquele momento, que pode repetir a parte ou a vizinhança de um nome. */
export interface Analyzed {
    part: string
    whole: string
}
/**
 * Onde está agora uma citação vista na análise; `null` quando não dá para ter certeza. Com a parte analisada intacta, a posição
 * dela vale; se o texto mudou, só o mesmo nome com a mesma vizinhança. O trecho procurado precisa ser único agora **e** no texto
 * de antes: se havia dois iguais e um foi apagado, o que sobrou pode ser o outro.
 */
export function locatePlace(text: string, { part, whole }: Analyzed, name: string, { start, before, after }: Place): number | null {
    const same = (piece: string) => (only(whole, piece) === null ? null : only(text, piece))
    const base = same(part)
    const around = base === null ? same(before + name + after) : null
    const at = base !== null ? base + start : around !== null ? around + before.length : null
    return at !== null && occurrences(text, name).some((span) => span.start === at) ? at : null
}

const escapeLabel = (label: string) => label.replace(/[\\[\]]/g, "\\$&")
/** Troca cada citação pelo seu link; com `at`, só a que começa ali. Nome maior primeiro: “Duque Varn” não vira link pela metade por causa de “Duque”. */
export function linkMentions(text: string, picks: readonly { text: string; href: string; at?: number }[]): { text: string; linked: number } {
    const spans: (Span & { value: string })[] = []
    for (const pick of [...picks].sort((a, b) => b.text.length - a.text.length))
        for (const span of occurrences(text, pick.text)) if ((pick.at === undefined || pick.at === span.start) && !spans.some((other) => span.start < other.end && span.end > other.start)) spans.push({ ...span, value: `[${escapeLabel(pick.text)}](${pick.href})` })
    let out = text
    for (const span of spans.sort((a, b) => b.start - a.start)) out = out.slice(0, span.start) + span.value + out.slice(span.end)
    return { text: out, linked: spans.length }
}

/** O texto em partes que cabem numa análise, sem cortar parágrafos quando dá. */
export function identifyParts(text: string, max: number): string[] {
    const parts: string[] = []
    let rest = text
    while (rest.length > max) {
        const line = rest.lastIndexOf("\n", max - 1)
        const cut = line > max / 2 ? line + 1 : max
        parts.push(rest.slice(0, cut))
        rest = rest.slice(cut)
    }
    parts.push(rest)
    return parts.filter((part) => part.trim())
}
