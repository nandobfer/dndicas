import { readFile } from "node:fs/promises"
import { MATERIAL_LIMITS } from "../../../materials/constants"
import { decodeText } from "../../../materials/formats"
import { cleanText, splitText } from "../../../materials/text"
import { inspectOffice } from "./zip"
import { ReaderError, type ReadUnit } from "./types"

const ROWS = 100
const cell = (value: unknown) => (value instanceof Date ? value.toISOString().slice(0, 10) : value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value)).replace(/\s+/g, " ").trim()

/**
 * Uma linha maior que uma parte, em pedaços. Cada um começa repetindo o fim do anterior, pelo menos o tamanho da maior
 * pesquisa: um nome que caia na divisão fica inteiro no pedaço seguinte.
 */
function piecesOf(line: string): { text: string; overlap: number }[] {
    const reach = MATERIAL_LIMITS.queryMax
    let end = 0
    return splitText(line, MATERIAL_LIMITS.partChars - reach * 2).map((piece) => {
        const at = line.indexOf(piece, end)
        let from = Math.max(0, end - reach)
        const word = line.lastIndexOf(" ", from) + 1
        if (from - word < reach) from = word
        else if (/[\udc00-\udfff]/.test(line[from]!)) from--
        const overlap = end - from
        end = at + piece.length
        return { text: line.slice(from, end), overlap }
    })
}

/**
 * Blocos de linhas: cada linha da planilha é uma linha do texto, então a posição leva de volta a ela. Um bloco fecha em 100
 * linhas ou antes de passar do tamanho de uma parte; uma linha maior que isso é dividida em partes dela mesma.
 */
function blocks(name: string, rows: readonly (readonly unknown[])[]): ReadUnit[] {
    const out: ReadUnit[] = []
    const push = (label: string, text: string, row: number, split: Pick<ReadUnit, "line" | "overlap"> = {}) => {
        out.push({ kind: "sheet", label: `${name} · ${label}`, text, row, ...split, tables: out.length ? [] : [{ title: name, start: 0 }] })
        if (out.length > MATERIAL_LIMITS.parts) throw new ReaderError("too-long")
    }
    let from = 1
    let lines: string[] = []
    let size = 0
    let filled = false
    const close = () => {
        if (filled) push(`linhas ${from} a ${from + lines.length - 1}`, lines.join("\n"), from)
        from += lines.length
        lines = []
        size = 0
        filled = false
    }
    for (const row of rows) {
        const line = cleanText(row.map(cell).join(" | ").replace(/(\s\|)+\s*$/, ""))
        if (line.length > MATERIAL_LIMITS.partChars) {
            close()
            const pieces = piecesOf(line)
            pieces.forEach((piece, i) => push(`linha ${from} (parte ${i + 1} de ${pieces.length})`, piece.text, from, { line: `${name}:${from}`, overlap: piece.overlap }))
            from++
            continue
        }
        if (size + line.length + 1 > MATERIAL_LIMITS.partChars) close()
        // Linha vazia vira um traço: sem ela, a contagem das linhas sairia do lugar.
        lines.push(line || "—")
        size += (line.length || 1) + 1
        filled ||= !!line.replace(/[|\s]/g, "")
        if (lines.length === ROWS) close()
    }
    close()
    return out
}

export async function readXlsx(file: string): Promise<{ units: ReadUnit[]; title: string | null }> {
    await inspectOffice(file, "xl/")
    const { default: readXlsxFile } = await import("read-excel-file/node")
    const sheets = await readXlsxFile(file).catch(() => {
        throw new ReaderError("corrupted")
    })
    return { units: sheets.flatMap(({ sheet, data }) => blocks(sheet, data)), title: null }
}

export async function readCsv(file: string): Promise<{ units: ReadUnit[]; title: string | null }> {
    const { default: Papa } = await import("papaparse")
    const { data } = Papa.parse<string[]>(decodeText(await readFile(file)), { skipEmptyLines: false })
    if (data.at(-1)?.every((value) => !value)) data.pop()
    return { units: blocks("Planilha", data), title: null }
}
