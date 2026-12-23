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

const escapeLabel = (label: string) => label.replace(/[\\[\]]/g, "\\$&")
/** Troca cada citação pelo seu link. Nome maior primeiro: “Duque Varn” não vira link pela metade por causa de “Duque”. */
export function linkMentions(text: string, picks: readonly { text: string; href: string }[]): { text: string; linked: number } {
    const spans: (Span & { value: string })[] = []
    for (const pick of [...picks].sort((a, b) => b.text.length - a.text.length))
        for (const span of occurrences(text, pick.text)) if (!spans.some((other) => span.start < other.end && span.end > other.start)) spans.push({ ...span, value: `[${escapeLabel(pick.text)}](${pick.href})` })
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
