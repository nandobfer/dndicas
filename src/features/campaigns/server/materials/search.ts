import type { z } from "zod"
import { MATERIAL_LIMITS as L, MATERIAL_PRIORITIES, type MaterialKind } from "../../materials/constants"
import type { searchSchema } from "../../materials/schema"
import { findMatches, phrasePattern, snippet, wordPatterns } from "../../materials/text"
import type { MaterialRef, SearchDto, SearchHitDto } from "../../materials/types"
import { marks, materials, parts, versions, type MarkDoc, type PartDoc } from "../../models/materials"
import type { Master } from "./access"
import { versionOf } from "./queries"
import { currentVersions } from "./review"

const PER_MATERIAL = 50
const PARTS = 400
type Found = Pick<PartDoc, "version" | "n" | "label" | "text" | "method" | "aiFrom" | "overlap" | "lines">

/** Instante da fala em que o trecho começa: as linhas do áudio estão no texto, uma por linha. */
export function instantOf(lines: PartDoc["lines"], start: number): number | undefined {
    let at = 0
    for (const line of lines ?? []) {
        at += line.text.length + 1
        if (start < at) return line.start
    }
    return undefined
}

/** Pesquisa sem acentos nas versões atuais (ou na versão pedida): a frase inteira; sem ela, páginas com todas as palavras. */
export async function searchMaterials(master: Master, input: z.infer<typeof searchSchema>): Promise<SearchDto> {
    const { campaignId } = master
    let scope: Map<string, string>
    if (input.material && input.version) {
        const { material, doc } = await versionOf(master, input.material, input.version)
        scope = new Map([[doc._id, material._id]])
    } else {
        scope = await currentVersions(campaignId)
        if (input.material) scope = new Map([...scope].filter(([, id]) => id === input.material))
    }
    const docs = await materials().find({ campaignId, _id: { $in: [...scope.values()] }, ...(input.category ? { category: input.category } : {}) }).toArray()
    const versionIds = [...scope].filter(([, id]) => docs.some((doc) => doc._id === id)).map(([id]) => id)
    if (!versionIds.length) return { groups: [], more: false }

    const run = async (filter: object) => {
        const out: (Found & { ranges: ReturnType<typeof findMatches> })[] = []
        const cursor = parts()
            .find({ version: { $in: versionIds }, ...filter }, { maxTimeMS: 15000 })
            .sort({ version: 1, n: 1 })
            .project<Found>({ version: 1, n: 1, label: 1, text: 1, method: 1, aiFrom: 1, overlap: 1, lines: 1 })
        for await (const row of cursor) {
            // O que cabe na repetição já foi apontado na parte anterior: a cópia não vira resultado nem ocupa lugar no teto.
            const ranges = findMatches(row.text, input.q, PER_MATERIAL).filter(({ end }) => end > (row.overlap ?? 0))
            if (ranges.length) out.push({ ...row, ranges })
            if (out.length > PARTS) break
        }
        return out
    }
    const words = wordPatterns(input.q)
    let rows = await run({ fold: { $regex: phrasePattern(input.q) } })
    if (!rows.length && words.length > 1) {
        const all = { $and: words.map((word) => ({ fold: { $regex: word } })) }
        const any = { $or: words.map((word) => ({ fold: { $regex: word } })) }
        // Uma linha de planilha dividida em partes vale como uma só: as palavras podem estar em pedaços diferentes.
        const split = await parts()
            .aggregate<{ _id: { version: string; line: string } }>(
                [
                    { $match: { version: { $in: versionIds }, line: { $exists: true }, ...any } },
                    { $group: { _id: { version: "$version", line: "$line" }, ...Object.fromEntries(words.map((word, i) => [`w${i}`, { $max: { $regexMatch: { input: "$fold", regex: { $literal: word } } } }])) } },
                    { $match: Object.fromEntries(words.map((_, i) => [`w${i}`, true])) },
                    { $sort: { _id: 1 } },
                    { $limit: PARTS + 1 },
                ],
                { maxTimeMS: 15000 },
            )
            .toArray()
        rows = await run({ $or: [all, ...split.map(({ _id: { version, line } }) => ({ version, line, ...any }))] })
    }
    // Mapas e imagens são achados pela descrição.
    const pictures = await marks().find({ version: { $in: versionIds }, type: { $in: ["map", "image"] } }).sort({ version: 1, order: 1 }).limit(2000).toArray()

    // Material e número vêm da própria versão que tem o trecho: a atual pode mudar, ou o material ser juntado, no meio da pesquisa.
    const own = new Map((await versions().find({ _id: { $in: versionIds } }).project<{ _id: string; material: string; version: number; kind: MaterialKind }>({ material: 1, version: 1, kind: 1 }).toArray()).map((row) => [row._id, row]))
    const groups = new Map<string, SearchHitDto[]>()
    let more = rows.length > PARTS
    const add = (version: string, hit: Omit<SearchHitDto, "ref"> & { ref: Omit<MaterialRef, "materialId" | "version"> }) => {
        const materialId = scope.get(version)!
        const source = own.get(version)
        // Excluída durante a pesquisa.
        if (!source) return
        const list = groups.get(materialId) ?? []
        if (list.length >= PER_MATERIAL) {
            more = true
            return
        }
        groups.set(materialId, [...list, { ...hit, ref: { materialId: source.material, version: source.version, ...hit.ref } }])
    }
    for (const row of rows.slice(0, PARTS))
        for (const range of row.ranges) {
            const at = instantOf(row.lines, range.start)
            add(row.version, { ref: { part: row.n, ...range, ...(at !== undefined ? { at } : {}) }, label: row.label, ...snippet(row.text, range), ai: !!row.method && row.method !== "native" && range.end > (row.aiFrom ?? 0) })
        }
    for (const mark of pictures as MarkDoc[]) {
        const range = findMatches(mark.title, input.q, 1)[0]
        if (range) add(mark.version, { ref: { part: mark.part }, label: mark.type === "map" ? "Mapa" : "Imagem", ...snippet(mark.title, range), ai: true })
    }

    const kinds = new Map([...own].map(([id, row]) => [scope.get(id)!, row.kind]))
    let left: number = L.hits
    const ordered = docs
        .filter((doc) => groups.has(doc._id))
        .sort((a, b) => MATERIAL_PRIORITIES.indexOf(a.priority) - MATERIAL_PRIORITIES.indexOf(b.priority) || a.title.localeCompare(b.title, "pt-BR"))
        .flatMap((doc) => {
            const hits = groups.get(doc._id)!.slice(0, left)
            if (hits.length < groups.get(doc._id)!.length) more = true
            left -= hits.length
            return hits.length ? [{ material: { id: doc._id, title: doc.title, kind: kinds.get(doc._id) ?? "text", category: doc.category, priority: doc.priority }, hits }] : []
        })
    return { groups: ordered, more }
}
