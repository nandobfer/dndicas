import { readFile } from "node:fs/promises"
import { MATERIAL_LIMITS } from "../../../materials/constants"
import { decodeText } from "../../../materials/formats"
import { cleanText } from "../../../materials/text"
import { inspectOffice } from "./zip"
import { ReaderError, type ReadUnit } from "./types"

const ROWS = 100
const cell = (value: unknown) => (value instanceof Date ? value.toISOString().slice(0, 10) : value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value)).replace(/\s+/g, " ").trim()

/** Blocos de linhas: cada linha da planilha é uma linha do texto, então a posição leva de volta a ela. */
function blocks(name: string, rows: readonly (readonly unknown[])[]): ReadUnit[] {
    const out: ReadUnit[] = []
    for (let from = 0; from < rows.length; from += ROWS) {
        const part = rows.slice(from, from + ROWS).map((row) => row.map(cell).join(" | ").replace(/(\s\|)+\s*$/, ""))
        if (!part.some((line) => line.replace(/[|\s]/g, ""))) continue
        // Linha vazia vira um traço: sem ela, a contagem das linhas sairia do lugar.
        const text = part.map((line) => cleanText(line) || "—").join("\n")
        if (text.length > MATERIAL_LIMITS.partChars * 5) throw new ReaderError("too-long")
        out.push({ kind: "sheet", label: `${name} · linhas ${from + 1} a ${from + part.length}`, text: text.slice(0, MATERIAL_LIMITS.partChars), row: from + 1, tables: from ? [] : [{ title: name, start: 0 }] })
        if (out.length > MATERIAL_LIMITS.parts) throw new ReaderError("too-long")
    }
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
