import { readFile } from "node:fs/promises"
import { MATERIAL_LIMITS } from "../../../materials/constants"
import { decodeText } from "../../../materials/formats"
import { cleanText, splitText } from "../../../materials/text"
import { inspectOffice } from "./zip"
import { ReaderError, type ReadUnit } from "./types"

const ROWS = 100
const cell = (value: unknown) => (value instanceof Date ? value.toISOString().slice(0, 10) : value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value)).replace(/\s+/g, " ").trim()

/**
 * Blocos de linhas: cada linha da planilha é uma linha do texto, então a posição leva de volta a ela. Um bloco fecha em 100
 * linhas ou antes de passar do tamanho de uma parte; uma linha maior que isso é dividida em partes dela mesma.
 */
function blocks(name: string, rows: readonly (readonly unknown[])[]): ReadUnit[] {
    const out: ReadUnit[] = []
    const push = (label: string, text: string, row: number) => {
        out.push({ kind: "sheet", label: `${name} · ${label}`, text, row, tables: out.length ? [] : [{ title: name, start: 0 }] })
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
            const pieces = splitText(line, MATERIAL_LIMITS.partChars)
            pieces.forEach((piece, i) => push(`linha ${from} (parte ${i + 1} de ${pieces.length})`, piece, from))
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
