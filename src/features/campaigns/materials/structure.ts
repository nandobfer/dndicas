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
    /** Lugar da linha do título no texto; nulo quando ele aparece, mas não dá para saber qual ocorrência é o título. */
    start: number | null
    /** Reconhecido pela IA na página digitalizada: completa o sumário do arquivo quando falta nele. */
    ai?: boolean
}
export interface StructurePart {
    n: number
    text: string
    label: string
    /** Número impresso na página, quando o PDF o declara. */
    printed?: string
    headings?: Heading[]
    tables?: { title: string; start: number | null }[]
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

const sameNumber = (a: string, b: string) => a === b || (numberOf(a) !== null && numberOf(a) === numberOf(b))

/** Numeração do título: "Capítulo III: A Torre" ou, sem a palavra, "3. A Torre". */
function numbering(title: string): { kind: "chapter" | "appendix" | "part"; value: string; name: string; bare: boolean } | null {
    const folded = foldText(title).replace(/\s+/g, " ").trim()
    const named = /^(?:(capitulo|cap\.|chapter|parte|part)\s*([0-9]+|[ivxlc]+)|(?:apendice|appendix)\s*([a-h]|[0-9]+|[ivxlc]+))\b[\s.):–—-]*(.*)$/.exec(folded)
    if (named) return { kind: named[3] ? "appendix" : named[1]!.startsWith("part") ? "part" : "chapter", value: (named[2] ?? named[3])!, name: named[4]!, bare: false }
    const bare = /^([0-9]{1,2})\s*[.):–-]\s*(\D.*)$/.exec(folded)
    return bare ? { kind: "chapter", value: bare[1]!, name: bare[2]!, bare: true } : null
}

function chapterPart(chapters: readonly MarkDto[], kind: "chapter" | "appendix", value: string): number | null {
    for (const mark of chapters) {
        const found = numbering(mark.title)
        if (found?.kind === kind && sameNumber(found.value, value)) return mark.part
    }
    return null
}

/** O mesmo título, ainda que só um dos dois traga a numeração ou o nome. */
function sameTitle(a: string, b: string): boolean {
    const [x, y] = [a, b].map((title) => foldText(title).replace(/\s+/g, " ").trim()) as [string, string]
    if (x === y) return true
    const [p, q] = [numbering(a), numbering(b)]
    if (p && q) return p.kind === q.kind && sameNumber(p.value, q.value) && ((!p.bare && !q.bare) || !p.name || !q.name || p.name === q.name)
    return p ? p.name === y : !!q && q.name === x
}

/**
 * Sumário do arquivo completado, na ordem das páginas, com os títulos que faltam nele. Já está lá o título de uma entrada da
 * mesma página ou do capítulo ou da seção ainda em curso: é o que se repete no alto de cada página.
 */
function complete(outline: readonly MarkDto[], read: readonly MarkDto[], room: number): MarkDto[] {
    const out = [...outline]
    for (const mark of read) {
        if (out.length - outline.length >= room) break
        const at = out.reduce((best, { part }, i) => (part <= mark.part && (best < 0 || part >= out[best]!.part) ? i : best), -1)
        let known = false
        let level = Infinity
        for (let i = at; i >= 0 && !known && (level > 1 || out[i]!.part === mark.part); i--) {
            const row = out[i]!
            if (row.part === mark.part || row.level < level) known = sameTitle(row.title, mark.title)
            level = Math.min(level, row.level)
        }
        if (!known) out.splice(at + 1, 0, mark)
    }
    return out
}

/** Marcas do material inteiro, a partir das partes já lidas e do sumário do arquivo. */
export function buildMarks(parts: readonly StructurePart[], outline: readonly OutlineItem[] = []): MarkDto[] {
    const heads: MarkDto[] = outline.map((item) => ({ type: item.level <= 1 ? "chapter" : "section", title: item.title, level: item.level, part: item.part, start: null, target: null }))
    // Com sumário no arquivo, o tamanho da letra não conta; o que a IA reconheceu completa o que falta nele.
    const read = parts.flatMap((part) =>
        [...(part.headings ?? [])]
            // Sem lugar certo, o título só entra se o arquivo já não o traz com lugar.
            .filter((heading, _, all) => (heads.length ? heading.ai : heading.start !== null || !all.some((row) => row.start !== null && foldText(row.title) === foldText(heading.title))))
            .sort((a, b) => (a.start ?? 0) - (b.start ?? 0))
            .map((heading): MarkDto => {
                const numbered = /^(capitulo|cap\.|chapter|apendice|appendix|parte|part)\s/.test(foldText(heading.title))
                return { type: numbered || heading.level <= 1 ? "chapter" : "section", title: heading.title, level: numbered ? 1 : heading.level, part: part.n, start: heading.start, target: null }
            }),
    )
    const printed = printedPages(parts)
    // O destino de uma referência é, primeiro, o que o sumário do arquivo diz.
    const chapters = [...heads, ...read].filter((mark) => mark.type === "chapter")
    const rest = parts.flatMap((part): MarkDto[] => {
        const mark = (type: MarkDto["type"], title: string, start: number | null = null): MarkDto => ({ type, title: title.slice(0, 160), level: 0, part: part.n, start, target: null })
        return [
            ...(part.tables ?? []).map((table) => mark("table", table.title || part.label, table.start)),
            ...findStatBlocks(part.text).map((block) => mark("sheet", block.title, block.start)),
            ...(part.visual ? [mark(part.visual.map ? "map" : "image", part.visual.description || part.label)] : []),
            ...findReferences(part, printed, chapters),
        ]
    })
    // Os títulos acrescentados não tiram o lugar das outras marcas.
    const titles = heads.length ? complete(heads, read, MATERIAL_LIMITS.marks - heads.length - rest.length) : read
    return [...titles, ...rest].slice(0, MATERIAL_LIMITS.marks)
}
