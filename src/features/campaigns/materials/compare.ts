import type { MaterialCategory, MaterialKind } from "./constants"
import { foldText } from "./text"

/** Comparação de materiais sem IA: amostra do texto (outra versão do mesmo livro?), nomes próprios e categoria provável. */
const SKETCH = 128
const SHINGLE = 6

function hash(words: readonly string[], at: number): number {
    let value = 0x811c9dc5
    for (let i = at; i < at + SHINGLE; i++) {
        const word = words[i]!
        for (let c = 0; c < word.length; c++) value = Math.imul(value ^ word.charCodeAt(c), 0x01000193)
        value = Math.imul(value ^ 32, 0x01000193)
    }
    return value >>> 0
}

/** Os menores hashes das sequências de palavras: dois textos parecidos guardam quase a mesma amostra. */
export function sketchOf(texts: Iterable<string>): number[] {
    let kept = new Set<number>()
    let ceiling = Infinity
    const trim = () => {
        const sorted = [...kept].sort((a, b) => a - b).slice(0, SKETCH)
        kept = new Set(sorted)
        if (sorted.length === SKETCH) ceiling = sorted.at(-1)!
    }
    for (const text of texts) {
        const words = foldText(text).match(/[\p{L}\p{N}]+/gu) ?? []
        for (let i = 0; i + SHINGLE <= words.length; i++) {
            const value = hash(words, i)
            if (value < ceiling) kept.add(value)
            if (kept.size > SKETCH * 16) trim()
        }
    }
    trim()
    return [...kept]
}

/** Parte do texto em comum, de 0 a 1. Amostra pequena demais não diz nada. */
export function similarity(a: readonly number[], b: readonly number[]): number {
    if (a.length < 32 || b.length < 32) return 0
    const [left, right] = [new Set(a), new Set(b)]
    const union = [...new Set([...a, ...b])].sort((x, y) => x - y).slice(0, Math.min(SKETCH, Math.max(a.length, b.length)))
    return union.filter((value) => left.has(value) && right.has(value)).length / union.length
}
export const SIMILAR = 0.4

const COMMON = new Set("capitulo pagina tabela apendice classe nivel pontos dano ataque acao acoes armadura teste resistencia mestre jogador jogadores personagem personagens chapter page table appendix level armor hit points damage action actions player players character characters dungeon master".split(" "))
const NAME = /\p{Lu}[\p{L}'’-]{2,}(?:\s+(?:(?:d[aeo]s?|of|the)\s+)?\p{Lu}[\p{L}'’-]{2,}){0,3}/gu

/** Nomes próprios da parte (dobrados). No começo da frase, só os compostos contam: ali toda palavra tem maiúscula. */
export function properNames(text: string, max = 60): string[] {
    const out = new Set<string>()
    for (const match of text.matchAll(NAME)) {
        const opening = !match.index || /[.!?:;•"“\n]\s*$/.test(text.slice(Math.max(0, match.index - 3), match.index))
        const words = foldText(match[0]).split(/\s+/)
        if ((opening && words.length < 2) || words.every((word) => COMMON.has(word))) continue
        out.add(words.join(" "))
        if (out.size >= max) break
    }
    return [...out]
}

const HINTS: [MaterialCategory, RegExp][] = [
    ["notes", /\b(notas?|anotac\w+|ideias?|rascunho|notes?|todo)\b/],
    ["history", /\b(historico|sessao|sessoes|recap|resumo da sessao|diario|session)\b/],
    ["background", /\b(antecedentes?|backstory|historia d[aeo]|biografia|background)\b/],
    ["visual", /\b(mapas?|maps?|arte|retratos?|imagens?|battlemaps?|tokens?)\b/],
    ["rules", /\b(regras?|manual|livro do jogador|guia do mestre|rules?|handbook|srd|homebrew)\b/],
    ["supplement", /\b(suplemento|expansao|bestiario|compendio|supplement|bestiary|monstros)\b/],
    ["universe", /\b(cenario|atlas|cronologia|reinos?|mundo|universo|lore|setting|gazetteer)\b/],
    ["adventure", /\b(aventura|campanha|adventure|campaign|masmorra|capitulo 1|chapter 1|one-?shot)\b/],
]

/** Primeira sugestão: pelo formato e pelo nome; depois da leitura, também pelas primeiras páginas. */
export function suggestCategory(kind: MaterialKind, name: string, sample = ""): MaterialCategory {
    const title = foldText(name).replace(/[_-]+/g, " ")
    const named = HINTS.find(([, pattern]) => pattern.test(title))?.[0]
    if (named) return named
    if (kind === "image") return "visual"
    if (kind === "audio") return "history"
    const text = foldText(sample.slice(0, 20000))
    const votes = HINTS.map(([category, pattern]) => [category, text.match(new RegExp(pattern, "g"))?.length ?? 0] as const).sort((a, b) => b[1] - a[1])
    if (votes[0]![1] >= 3) return votes[0]![0]
    return kind === "pdf" ? "adventure" : "notes"
}
