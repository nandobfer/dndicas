import { DomainError } from "@/lib/api/route"
import { conflicts, materials, parts, versions } from "../../models/materials"
import type { StructureConfig, StructureDoc } from "../../models/structure"
import { MATERIAL_PRIORITIES } from "../../materials/constants"
import { evidenceOf, type Passage } from "../../structure/provenance"
import type { SourceRef } from "../../structure/types"
import { versionOf } from "../materials/queries"

/** O que a estruturação lê dos materiais: trechos em ordem, agrupados em pedidos de tamanho parecido. */
const PASSAGE = 6000
const BLOCK = 24000

export interface BlockPassage extends Passage {
    code: string
    label: string
}
export interface Block {
    title: string
    materialId: string
    versionId: string
    passages: BlockPassage[]
}
export interface Source {
    materialId: string
    /** Um trecho pode ler uma versão e outro trecho, outra (DND-130). Ausente nas rodadas começadas antes disso. */
    versionId?: string
    title: string
    master: boolean
    /** Posição na precedência: quanto menor, mais vale. */
    rank: number
}

/** Corta no fim de um parágrafo, de uma frase ou de uma palavra, o que vier primeiro. */
export function slices(text: string, max = PASSAGE): { offset: number; text: string }[] {
    const out: { offset: number; text: string }[] = []
    for (let from = 0; from < text.length; ) {
        let to = Math.min(text.length, from + max)
        if (to < text.length) {
            const piece = text.slice(from, to)
            const cut = [piece.lastIndexOf("\n\n"), piece.lastIndexOf("\n"), piece.lastIndexOf(". "), piece.lastIndexOf(" ")].find((at) => at > max / 2)
            if (cut) to = from + cut + 1
        }
        out.push({ offset: from, text: text.slice(from, to) })
        from = to
    }
    return out.filter((piece) => piece.text.trim())
}

/** Uma fonte por versão usada. Alta antes de normal antes de baixa; empate, as notas do mestre antes do resto. */
export async function loadSources(campaignId: string, config: Pick<StructureConfig, "materials">): Promise<Source[]> {
    const docs = await materials().find({ campaignId, _id: { $in: config.materials.map((row) => row.materialId) } }).toArray()
    return docs
        .map((doc) => ({ materialId: doc._id, title: doc.title, master: doc.category === "notes", rank: MATERIAL_PRIORITIES.indexOf(doc.priority) * 2 + (doc.category === "notes" ? 0 : 1) }))
        .sort((a, b) => a.rank - b.rank || a.title.localeCompare(b.title, "pt-BR"))
        .flatMap((source) => config.materials.filter((row) => row.materialId === source.materialId).map(({ versionId }) => ({ ...source, versionId })))
}

/** `within`: só estas partes de cada fonte (o trecho de um capítulo, DND-129). */
export async function loadBlocks(campaignId: string, config: Pick<StructureConfig, "materials">, sources: readonly Source[], within: (source: Source, part: number) => boolean = () => true): Promise<{ blocks: Block[]; gaps: StructureDoc["gaps"] }> {
    const blocks: Block[] = []
    const gaps = new Map<string, number>()
    for (const source of sources) {
        const { versionId, version } = config.materials.find((row) => (source.versionId ? row.versionId === source.versionId : row.materialId === source.materialId))!
        // Versão excluída depois do início: conta como não lida, sem parar o resto.
        const all = (await versions().findOne({ _id: versionId, campaignId, state: { $nin: ["uploading", "removing"] } }, { projection: { _id: 1 } }))
            ? await parts().find({ version: versionId }).sort({ n: 1 }).project<{ n: number; label: string; text: string; state: string; overlap?: number; visual?: { description: string } }>({ n: 1, label: 1, text: 1, state: 1, overlap: 1, visual: 1 }).toArray()
            : []
        const rows = all.filter((part) => within(source, part.n))
        const missing = rows.filter((part) => part.state !== "done").length
        if (missing || !rows.length) gaps.set(source.materialId, (gaps.get(source.materialId) ?? 0) + missing)
        let block: Block | null = null
        let size = 0
        for (const part of rows) {
            if (part.state !== "done") continue
            const start = part.overlap ?? 0
            for (const piece of slices(part.text.slice(start))) {
                if (!block || size + piece.text.length > BLOCK) {
                    block = { title: source.title, materialId: source.materialId, versionId, passages: [] }
                    size = 0
                    blocks.push(block)
                }
                block.passages.push({ code: `S${block.passages.length + 1}`, label: part.label, text: piece.text, master: source.master, ref: { materialId: source.materialId, version, part: part.n, offset: start + piece.offset } })
                size += piece.text.length
            }
        }
    }
    return { blocks, gaps: [...gaps].map(([materialId, parts]) => ({ materialId, parts })) }
}

/** O texto da própria fonte em volta de uma citação guardada, no lugar exato que o link dela abre, mesmo que o material tenha sido juntado a outro. Se a versão foi excluída, resta a citação. */
export async function passageAt(campaignId: string, source: SourceRef): Promise<string> {
    const { materialId, version, part: n, quote } = source
    const doc = await versionOf({ campaignId }, materialId, version).then(
        (found) => found.doc,
        (error) => {
            if (error instanceof DomainError && error.status === 404) return null
            throw error
        },
    )
    const part = doc && (await parts().findOne({ version: doc._id, n, state: "done" }, { projection: { text: 1 } }))
    return part ? evidenceOf({ text: part.text, master: false, ref: { materialId, version, part: n, offset: 0 } }, source) : quote
}

/** Divergências entre materiais que o mestre já resolveu: o lado escolhido e o que não vale. */
export async function decidedConflicts(campaignId: string, config: Pick<StructureConfig, "materials">): Promise<{ topic: string; keep: string; drop: string }[]> {
    const used = config.materials.map((row) => row.versionId)
    const rows = await conflicts().find({ campaignId, decision: { $in: ["a", "b"] }, "a.version": { $in: used }, "b.version": { $in: used } }).sort({ _id: 1 }).toArray()
    return rows.map((row) => ({ topic: row.topic, keep: row[row.decision as "a" | "b"].quote, drop: row[row.decision === "a" ? "b" : "a"].quote }))
}
