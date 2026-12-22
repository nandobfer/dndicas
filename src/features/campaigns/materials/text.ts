const fold = new Map<string, string>()
/**
 * Texto para a pesquisa: sem acentos e em minúsculas, com exatamente o mesmo comprimento do original. A posição de uma
 * ocorrência no texto dobrado é a posição no texto que o mestre vê.
 */
export function foldText(text: string): string {
    let out = ""
    for (let i = 0; i < text.length; i++) {
        const char = text[i]!
        if (char < "\u0080") {
            out += char.toLowerCase()
            continue
        }
        let plain = fold.get(char)
        if (plain === undefined) {
            const base = char.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
            plain = base.length === 1 ? base : char
            if (fold.size < 5000) fold.set(char, plain)
        }
        out += plain
    }
    return out
}

/** Texto como fica guardado: composto (NFC), sem caracteres de controle nem espaços repetidos. Não corta nada. */
export function cleanText(text: string): string {
    return text
        .normalize("NFC")
        .replace(/\r\n?/g, "\n")
         
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufffe\uffff]/g, "")
        .replace(/[ \t\u00a0]+/g, " ")
        .replace(/ ?\n ?/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim()
}

/** Divide um texto longo em pedaços de até `max`, sem perder nada: na quebra de linha, no fim da frase ou entre palavras. */
export function splitText(text: string, max: number): string[] {
    const out: string[] = []
    let from = 0
    while (text.length - from > max) {
        const view = text.slice(from, from + max + 1)
        const cuts = [view.lastIndexOf("\n"), view.lastIndexOf(". ") + 1, view.lastIndexOf(" ")]
        // Sem lugar bom na segunda metade, corta no limite, nunca no meio de um caractere duplo.
        const at = cuts.find((cut) => cut > max / 2) ?? (/[\ud800-\udbff]/.test(view[max - 1]!) ? max - 1 : max)
        out.push(view.slice(0, at).trim())
        from += at
    }
    return [...out, text.slice(from).trim()].filter(Boolean)
}

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
export const queryWords = (query: string) => foldText(query.normalize("NFC")).split(/\s+/).filter(Boolean)
/** A frase, aceitando quebra de linha entre as palavras. */
export const phrasePattern = (query: string) => queryWords(query).map(escape).join("\\s+")
export const wordPatterns = (query: string) => queryWords(query).map(escape)

/** Ocorrências do termo no texto: a frase; sem ela, as palavras. */
export function findMatches(text: string, query: string, max = 200): { start: number; end: number }[] {
    const words = wordPatterns(query)
    if (!words.length) return []
    const folded = foldText(text)
    const run = (pattern: string) => {
        const out: { start: number; end: number }[] = []
        for (const match of folded.matchAll(new RegExp(pattern, "g"))) {
            out.push({ start: match.index, end: match.index + match[0].length })
            if (out.length >= max) break
        }
        return out
    }
    const phrase = run(phrasePattern(query))
    return phrase.length || words.length === 1 ? phrase : run(words.join("|"))
}

/** Começos das linhas que são só o título, sem contar a pontuação em volta: uma menção no meio de uma frase não é título. */
export function titleLines(text: string, title: string): number[] {
    const phrase = phrasePattern(title)
    if (!phrase) return []
    const edge = "[^\\p{L}\\p{N}\\n]*"
    return [...foldText(text).matchAll(new RegExp(`(?<=^|\\n)(${edge}?)${phrase}(?=${edge}(?:\\n|$))`, "gu"))].map((match) => match.index + match[1]!.length)
}

/** Trecho em volta de uma ocorrência, cortado em palavra inteira. */
export function snippet(text: string, { start, end }: { start: number; end: number }, around = 90) {
    let from = Math.max(0, start - around)
    let to = Math.min(text.length, end + around)
    while (from > 0 && from < start && /\S/.test(text[from - 1]!)) from++
    while (to < text.length && to > end && /\S/.test(text[to]!)) to--
    const flat = (value: string) => value.replace(/\s+/g, " ")
    return { before: (from > 0 ? "…" : "") + flat(text.slice(from, start)), match: flat(text.slice(start, end)), after: flat(text.slice(end, to)) + (to < text.length ? "…" : "") }
}

/** Posição de uma citação no texto, ignorando só espaços, acentos e maiúsculas; nula quando ela não está lá. */
export function locateQuote(text: string, quote: string): { start: number; end: number } | null {
    const words = queryWords(quote)
    if (words.join("").length < 8) return null
    const match = new RegExp(words.map(escape).join("\\s+")).exec(foldText(text))
    return match ? { start: match.index, end: match.index + match[0].length } : null
}
