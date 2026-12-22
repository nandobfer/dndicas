import { readFile } from "node:fs/promises"
import { Parser } from "htmlparser2"
import { MATERIAL_LIMITS } from "../../../materials/constants"
import { decodeText } from "../../../materials/formats"
import { cleanText } from "../../../materials/text"
import { inspectOffice } from "./zip"
import { ReaderError, type ReadUnit } from "./types"

export type Block = { type: "heading"; level: number; text: string } | { type: "text"; text: string } | { type: "table"; text: string }

/** Tamanho alvo de uma seção sem títulos: cerca de duas páginas. */
const SECTION_CHARS = 6000

/** Junta blocos em seções: cada título de nível 1 a 3 abre uma, e as longas são divididas entre parágrafos. */
export function sections(blocks: readonly Block[]): ReadUnit[] {
    const out: ReadUnit[] = []
    let unit: ReadUnit | null = null
    let heading = ""
    let continued = 0
    const close = () => {
        if (unit?.text) out.push(unit)
        unit = null
    }
    const open = (): ReadUnit => {
        const label = heading ? (continued ? `${heading} (${continued + 1})` : heading) : `Trecho ${out.length + 1}`
        return { kind: "section", label: label.slice(0, 160), text: "", headings: [], tables: [] }
    }
    for (const block of blocks) {
        for (const piece of split(block)) {
            if (piece.type === "heading" && piece.level <= 3) {
                // Um título logo abaixo do outro ("Capítulo 1" / "A chegada") fica na mesma seção.
                const onlyTitles = unit !== null && (unit as ReadUnit).text.split("\n").length === (unit as ReadUnit).headings!.length
                if (!onlyTitles) {
                    close()
                    heading = piece.text
                    continued = 0
                }
            } else if (unit && (unit as ReadUnit).text.length + piece.text.length > SECTION_CHARS) {
                close()
                continued++
            }
            const current: ReadUnit = unit ?? open()
            unit = current
            const start = current.text ? current.text.length + 1 : 0
            current.text += (current.text ? "\n" : "") + piece.text
            if (piece.type === "heading") current.headings!.push({ title: piece.text.slice(0, 160), level: piece.level, start })
            if (piece.type === "table") current.tables!.push({ title: piece.text.split("\n")[0]!.slice(0, 120), start })
        }
        if (out.length > MATERIAL_LIMITS.parts) throw new ReaderError("too-long")
    }
    close()
    return out
}

function* split(block: Block): Generator<Block> {
    const text = cleanText(block.text)
    if (!text && block.text.trim() === "") return
    if (block.type === "heading") {
        const title = text.replace(/\n/g, " ")
        if (title) yield { ...block, text: title }
        return
    }
    let rest = text
    while (rest.length > SECTION_CHARS) {
        const cut = Math.max(rest.lastIndexOf("\n", SECTION_CHARS), rest.lastIndexOf(". ", SECTION_CHARS) + 1, 0) || rest.lastIndexOf(" ", SECTION_CHARS)
        const at = cut > SECTION_CHARS / 2 ? cut : SECTION_CHARS
        yield { ...block, text: rest.slice(0, at).trim() }
        rest = rest.slice(at).trim()
    }
    if (rest) yield { ...block, text: rest }
}

const SKIP = new Set(["script", "style", "noscript", "template", "svg", "nav", "footer", "aside", "form", "iframe", "head", "button"])
const BREAK = new Set(["p", "div", "li", "ul", "ol", "section", "article", "main", "header", "blockquote", "pre", "dl", "dt", "dd", "figure", "figcaption", "hr", "address"])

/** HTML em blocos de texto. Nada é executado nem buscado: só o texto, os títulos e as tabelas saem daqui. */
export function htmlBlocks(html: string): { blocks: Block[]; title: string | null } {
    const blocks: Block[] = []
    let text = ""
    let title = ""
    let inTitle = false
    let skipped = 0
    let level = 0
    let rows: string[][] | null = null
    let depth = 0
    const flush = () => {
        const value = text.trim()
        text = ""
        if (value) blocks.push(level ? { type: "heading", level, text: value } : { type: "text", text: value })
    }
    const parser = new Parser(
        {
            onopentag(name) {
                if (name === "title" && !title) inTitle = true
                if (SKIP.has(name) && name !== "head") skipped++
                if (skipped) return
                if (name === "table") {
                    if (!depth++) {
                        flush()
                        rows = []
                    }
                } else if (rows) {
                    if (name === "tr") rows.push([])
                    if (name === "td" || name === "th") text = ""
                    if (name === "br") text += " "
                } else if (/^h[1-6]$/.test(name)) {
                    flush()
                    level = Number(name[1])
                } else if (name === "br") text += "\n"
                else if (BREAK.has(name)) {
                    flush()
                    if (name === "li") text = "• "
                }
            },
            ontext(value) {
                if (inTitle) title += value
                else if (!skipped) text += value.replace(/\s+/g, " ")
            },
            onclosetag(name) {
                if (name === "title") inTitle = false
                if (SKIP.has(name) && name !== "head") {
                    skipped = Math.max(0, skipped - 1)
                    return
                }
                if (skipped) return
                if (name === "table") {
                    depth = Math.max(0, depth - 1)
                    if (depth || !rows) return
                    const value = rows.filter((row) => row.some(Boolean)).map((row) => row.join(" | ")).join("\n")
                    rows = null
                    text = ""
                    if (value) blocks.push({ type: "table", text: value })
                } else if (rows) {
                    if (name === "td" || name === "th") {
                        rows.at(-1)?.push(text.replace(/\s+/g, " ").trim())
                        text = ""
                    } else if (BREAK.has(name)) text += " "
                } else if (/^h[1-6]$/.test(name)) {
                    flush()
                    level = 0
                } else if (BREAK.has(name)) flush()
            },
        },
        { decodeEntities: true },
    )
    parser.write(html)
    parser.end()
    flush()
    return { blocks, title: title.replace(/\s+/g, " ").trim().slice(0, 160) || null }
}

export async function readDocx(file: string): Promise<{ units: ReadUnit[]; title: string | null }> {
    await inspectOffice(file, "word/")
    const mammoth = (await import("mammoth")).default
    const { value } = await mammoth
        .convertToHtml({ path: file }, { convertImage: mammoth.images.imgElement(async () => ({ src: "" })), externalFileAccess: false } as Parameters<typeof mammoth.convertToHtml>[1])
        .catch(() => {
            throw new ReaderError("corrupted")
        })
    const { blocks } = htmlBlocks(value)
    return { units: sections(blocks), title: null }
}

export async function readWeb(file: string): Promise<{ units: ReadUnit[]; title: string | null }> {
    const { blocks, title } = htmlBlocks(decodeText(await readFile(file)))
    return { units: sections(blocks), title }
}

export async function readText(file: string): Promise<{ units: ReadUnit[]; title: string | null }> {
    const text = decodeText(await readFile(file))
    if (text.length > 20 * MATERIAL_LIMITS.textChars) throw new ReaderError("too-long")
    return { units: sections(markdownBlocks(text)), title: null }
}

/** Títulos e tabelas do Markdown; o resto segue como parágrafos. */
export function markdownBlocks(text: string): Block[] {
    const out: Block[] = []
    let fence = false
    let buffer: string[] = []
    let table: string[] = []
    const flush = () => {
        if (table.length > 1) out.push({ type: "table", text: table.filter((row) => !/^\|?[\s:|-]+$/.test(row)).map((row) => row.replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim()).join(" | ")).join("\n") })
        else buffer.push(...table)
        table = []
        if (buffer.join("").trim()) out.push({ type: "text", text: buffer.join("\n") })
        buffer = []
    }
    for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
        if (/^\s*(```|~~~)/.test(line)) fence = !fence
        const heading = fence ? null : /^\s{0,3}(#{1,6})\s+(.+?)\s*#*$/.exec(line)
        if (heading) {
            flush()
            out.push({ type: "heading", level: heading[1]!.length, text: heading[2]!.replace(/[*_`]/g, "") })
        } else if (!fence && /^\s*\|.*\|\s*$/.test(line)) {
            if (!table.length && buffer.length) flush()
            table.push(line.trim())
        } else {
            if (table.length) flush()
            if (line.trim() || fence) buffer.push(line)
            else flush()
        }
    }
    flush()
    return out
}
