import { MATERIAL_LIMITS } from "./constants"
import { foldText } from "./text"
import type { MarkDto } from "./types"

/**
 * Estrutura de um material, tirada do texto já lido, sem IA: capítulos e seções pelos títulos, fichas pelos campos típicos,
 * tabelas, mapas e referências cruzadas. Funções puras; a navegação por página não depende delas.
 */
export interface Heading {
    title: string
    /** 1 = capítulo; dali para baixo, seção. */
    level: number
    start: number
}
export interface StructurePart {
    n: number
    text: string
    label: string
    /** Número impresso na página, quando o PDF o declara. */
    printed?: string
    headings?: Heading[]
    tables?: { title: string; start: number }[]
    visual?: { description: string; map: boolean } | null
    kind: string
}
export interface OutlineItem {
    title: string
    level: number
    part: number
}

const ABILITIES = [/\b(for|str)\b/, /\b(des|dex)\b/, /\bcon\b/, /\bint\b/, /\b(sab|wis)\b/, /\b(car|cha)\b/]
const ARMOR = /\b(ca|ac|classe de armadura|armor class)\b\s*:?\s*\d/g
const HIT = /\b(pv|hp|pontos de vida|hit points)\b\s*:?\s*\d/
const EXTRA = /\b(nd|cr|nivel de desafio|challenge|deslocamento|speed)\b\s*:?\s*\d/

/** Fichas de criatura: CA e PV por perto, com atributos ou nível de desafio. O nome é a linha curta logo acima. */
export function findStatBlocks(text: string): { title: string; start: number }[] {
    const folded = foldText(text)
    const out: { title: string; start: number }[] = []
    let last = -1
    for (const match of folded.matchAll(ARMOR)) {
        const at = match.index
        if (at < last) continue
        const near = folded.slice(Math.max(0, at - 200), at + 900)
        if (!HIT.test(near) || (ABILITIES.filter((ability) => ability.test(near)).length < 4 && !EXTRA.test(near))) continue
        const above = text.slice(Math.max(0, at - 300), at).split("\n").slice(0, -1).map((line) => line.trim()).filter(Boolean)
        // Entre o nome e a CA costuma haver a linha de tamanho e tendência ("Humanoide Médio, neutro").
        const name = above.slice(-3).find((line) => line.length <= 60 && !/[.,;:]$/.test(line) && !/,/.test(line)) ?? above.at(-1)?.slice(0, 60)
        const start = name ? text.lastIndexOf(name, at) : at
        out.push({ title: name ?? "Ficha", start: Math.max(0, start) })
        last = at + 900
    }
    return out
}

const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 }
export function numberOf(value: string): number | null {
    if (/^\d+$/.test(value)) return Number(value)
    const letters = value.toLowerCase()
    if (!/^[ivxlc]+$/.test(letters)) return null
    let total = 0
    for (let i = 0; i < letters.length; i++) {
        const now = ROMAN[letters[i]!]!
        total += now < (ROMAN[letters[i + 1] ?? ""] ?? 0) ? -now : now
    }
    return total
}

/**
 * Página do material para cada número impresso. Vale o rótulo do PDF; sem ele, o número no topo ou no rodapé, só quando a
 * maioria das páginas concorda na diferença entre o impresso e a posição.
 */
export function printedPages(parts: readonly StructurePart[]): Map<string, number> {
    const out = new Map<string, number>()
    const pages = parts.filter((part) => part.kind === "page")
    const labelled = pages.filter((part) => part.printed)
    if (labelled.length) {
        for (const part of labelled) if (!out.has(part.printed!.toLowerCase())) out.set(part.printed!.toLowerCase(), part.n)
        return out
    }
    const shifts = new Map<number, number>()
    let seen = 0
    for (const part of pages) {
        const lines = part.text.split("\n").map((line) => line.trim()).filter(Boolean)
        const found = [lines.at(-1), lines[0]].map((line) => /^(?:p[áa]g(?:ina|\.)?\s*)?(\d{1,4})$/i.exec(line ?? "")?.[1]).find(Boolean)
        if (!found) continue
        seen++
        const shift = Number(found) - part.n
        shifts.set(shift, (shifts.get(shift) ?? 0) + 1)
    }
    const [shift, votes] = [...shifts].sort((a, b) => b[1] - a[1])[0] ?? [0, 0]
    if (votes >= 3 && votes / seen >= 0.6) for (const part of pages) if (part.n + shift > 0) out.set(String(part.n + shift), part.n)
    return out
}

const REFERENCE = /\b(?:(?:ver|veja|vide|consulte|confira|see)\s+(?:tambem\s+)?(?:(?:o|a|na|no|the)\s+)?)?(capitulo|cap\.|chapter|apendice|appendix|pagina|pag\.|page|p\.)\s*([0-9]{1,4}|[ivxlc]{1,7}\b|[a-h]\b)/g
const CUE = /^(ver|veja|vide|consulte|confira|see)\b/

/** Referências cruzadas do texto. Sem destino certo, `target` fica nulo e ela segue como texto comum. */
export function findReferences(part: StructurePart, printed: ReadonlyMap<string, number>, chapters: readonly MarkDto[]): MarkDto[] {
    const folded = foldText(part.text)
    const out: MarkDto[] = []
    for (const match of folded.matchAll(REFERENCE)) {
        const [whole, kind, value] = match as unknown as [string, string, string]
        const page = /^(pag|p\.)/.test(kind)
        const lineStart = folded.lastIndexOf("\n", match.index) + 1
        // O próprio título "Capítulo 3" não é uma referência a ele.
        if (!page && !CUE.test(whole) && !folded.slice(lineStart, match.index).trim()) continue
        const target = page ? (printed.get(value.toLowerCase()) ?? null) : chapterPart(chapters, /^(apend|append)/.test(kind) ? "appendix" : "chapter", value)
        if (target === part.n) continue
        out.push({ type: "reference", title: part.text.slice(match.index, match.index + whole.length).replace(/\s+/g, " "), level: 0, part: part.n, start: match.index, target })
    }
    return out
}

function chapterPart(chapters: readonly MarkDto[], kind: "chapter" | "appendix", value: string): number | null {
    const wanted = numberOf(value)
    for (const mark of chapters) {
        const title = foldText(mark.title)
        const named = kind === "chapter" ? /^(?:capitulo|cap\.|chapter)\s*([0-9]+|[ivxlc]+)\b/.exec(title) : /^(?:apendice|appendix)\s*([a-h]|[0-9]+|[ivxlc]+)\b/.exec(title)
        const bare = kind === "chapter" ? /^([0-9]{1,2})\s*[.):–-]\s*\D/.exec(title) : null
        const found = (named ?? bare)?.[1]
        if (found && (found === value || (wanted !== null && numberOf(found) === wanted))) return mark.part
    }
    return null
}

/** Marcas do material inteiro, a partir das partes já lidas e do sumário do arquivo. */
export function buildMarks(parts: readonly StructurePart[], outline: readonly OutlineItem[] = []): MarkDto[] {
    const heads: MarkDto[] = outline.map((item) => ({ type: item.level <= 1 ? "chapter" : "section", title: item.title, level: item.level, part: item.part, start: null, target: null }))
    if (!heads.length)
        for (const part of parts)
            for (const heading of part.headings ?? []) {
                const numbered = /^(capitulo|cap\.|chapter|apendice|appendix|parte|part)\s/.test(foldText(heading.title))
                heads.push({ type: numbered || heading.level <= 1 ? "chapter" : "section", title: heading.title, level: numbered ? 1 : heading.level, part: part.n, start: heading.start, target: null })
            }
    const printed = printedPages(parts)
    const chapters = heads.filter((mark) => mark.type === "chapter")
    const rest = parts.flatMap((part): MarkDto[] => {
        const mark = (type: MarkDto["type"], title: string, start: number | null = null): MarkDto => ({ type, title: title.slice(0, 160), level: 0, part: part.n, start, target: null })
        return [
            ...(part.tables ?? []).map((table) => mark("table", table.title || part.label, table.start)),
            ...findStatBlocks(part.text).map((block) => mark("sheet", block.title, block.start)),
            ...(part.visual ? [mark(part.visual.map ? "map" : "image", part.visual.description || part.label)] : []),
            ...findReferences(part, printed, chapters),
        ]
    })
    return [...heads, ...rest].slice(0, MATERIAL_LIMITS.marks)
}
