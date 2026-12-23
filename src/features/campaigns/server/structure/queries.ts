import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { materials, parts, versions, type PartDoc } from "../../models/materials"
import { structures, structureStages, type StructureConfig, type StructureDoc } from "../../models/structure"
import { STRUCTURE_FAILURES, STRUCTURE_STAGES } from "../../structure/constants"
import type { StructureDto, StructureEstimateDto, StructureItemDto, StructureRecordDto, StructureRunDto } from "../../structure/dto"
import type { StructureStartInput } from "../../structure/schema"
import { effective, type Segment, type StructureContent } from "../../structure/types"
import { loadRecords } from "../analysis/records"
import { journalLinkTargets } from "../journal/markdown"
import type { Master } from "../materials/access"
import { houseRulesOf } from "../plan/house-rules"
import { excerptOf } from "../world/records"
import { stageId } from "./ai"
import { loadBlocks, loadSources } from "./blocks"
import { CHARS_PER_TOKEN, costDto, paidRows, priceOf } from "./costs"
import { loadItems, settleItem, type StoredItem } from "./items"
import { readInstructions, readPrompt } from "./prompts"

/** Leituras da estruturação (DND-128). Os DTOs são montados campo a campo; posse, hash e estado interno não saem do servidor. */
const ORIGIN = "campaign-structure"

const itemDto = ({ machine, edit, applied, ...item }: StoredItem): StructureItemDto => ({ ...item, content: effective({ machine, edit }), original: edit ? machine : null, entryId: applied?.entryId ?? null })

export const segmentsOf = (content: Partial<StructureContent>): Segment[] => [...(content.segments ?? []), ...(content.conditions ?? []), ...(content.choices ?? []), ...(content.consequences ?? []), ...(content.motivation ? [content.motivation] : [])]
export const idsOf = (content: Partial<StructureContent>) => [
    ...(content.involved ?? []),
    ...(content.relations ?? []).map((row) => row.id),
    ...(content.location ? [content.location] : []),
    ...segmentsOf(content).flatMap((segment) => journalLinkTargets(segment.text).flatMap((target) => ("entryId" in target ? [target.entryId] : []))),
]

export async function readStructure(master: Master): Promise<StructureDto> {
    const { campaignId } = master
    const { settings } = await loadCampaignStructurer()
    const [doc, stored, ai] = await Promise.all([structures().findOne({ _id: campaignId }), loadItems(campaignId), structurerAvailability(settings)])
    const base = { campaignId, canEdit: master.status === "active", ai: { available: ai.available, reason: ai.available ? null : STRUCTURE_FAILURES.unavailable } }
    if (!doc) return { ...base, run: null, items: [], records: [], sources: { titles: {}, labels: {} } }

    const records = await loadRecords(campaignId, null)
    const own = new Set(stored.map((item) => item.id))
    const items = stored.map((item) => settleItem(item, records, own))
    const wanted = new Set(items.flatMap((item) => [...item.options, ...(item.target ? [item.target] : [])]))
    const cited = new Set(items.flatMap((item) => [...idsOf(effective(item)), ...idsOf(item.update ?? {}), ...(item.applied ? [item.applied.entryId] : [])]))
    const contents = items.flatMap((item) => [item.machine, item.edit ?? {}, item.update ?? {}])
    const refs = [...contents.flatMap(segmentsOf), ...doc.contradictions.flatMap((row) => [row.kept, row.dropped])].flatMap((segment) => segment.sources)
    return {
        ...base,
        run: await runDto(doc),
        items: items.map(itemDto),
        records: records.filter((record) => wanted.has(record.id) || (record.entry && cited.has(record.entry.id))).map((record): StructureRecordDto => ({ id: record.id, entryId: record.entry?.id ?? null, kind: record.kind, title: record.title, excerpt: excerptOf(record.entry?.body ?? "", 120) })),
        sources: await sourcesDto(campaignId, refs),
    }
}

export async function sourcesDto(campaignId: string, refs: { materialId: string; version: number; part: number }[]): Promise<StructureDto["sources"]> {
    const ids = [...new Set(refs.map((ref) => ref.materialId))]
    if (!ids.length) return { titles: {}, labels: {} }
    const [docs, list] = await Promise.all([
        materials().find({ campaignId, _id: { $in: ids } }, { projection: { title: 1 } }).toArray(),
        versions().find({ campaignId, material: { $in: ids } }, { projection: { material: 1, version: 1 } }).toArray(),
    ])
    const place = new Map(list.map((row) => [`${row.material}:${row.version}`, row._id]))
    const wanted = new Map<string, string>(refs.flatMap((ref) => {
        const version = place.get(`${ref.materialId}:${ref.version}`)
        return version ? [[`${version}:${ref.part}` as const, `${ref.materialId}:${ref.version}:${ref.part}`] as const] : []
    }))
    const rows = await parts().find({ _id: { $in: [...wanted.keys()] as PartDoc["_id"][] } }, { projection: { label: 1 } }).toArray()
    return { titles: Object.fromEntries(docs.map((doc) => [doc._id, doc.title])), labels: Object.fromEntries(rows.map((row) => [wanted.get(row._id)!, row.label])) }
}

async function runDto(doc: StructureDoc): Promise<StructureRunDto> {
    const { config } = doc
    const [docs, cost, houseRules] = await Promise.all([
        materials().find({ campaignId: doc._id, _id: { $in: config.materials.map((row) => row.materialId) } }, { projection: { title: 1, current: 1 } }).toArray(),
        paidRows(ORIGIN, doc._id).then((rows) => costDto(rows, doc.round ?? 0, STRUCTURE_STAGES)),
        houseRulesOf(doc._id),
    ])
    const byId = new Map(docs.map((row) => [row._id, row]))
    const iso = (at: number | undefined) => (at ? new Date(at).toISOString() : null)
    return {
        revision: doc.revision,
        state: doc.state,
        failure: doc.state === "failed" && doc.failure ? STRUCTURE_FAILURES[doc.failure] : null,
        config: { materials: config.materials.map((row) => row.materialId).filter((id) => byId.has(id)), idea: config.idea, houseRules, freedom: config.freedom, levels: config.levels, chapters: config.chapters },
        progress: doc.progress,
        redoing: doc.state === "running" ? (doc.redo?.item ?? null) : null,
        gaps: doc.gaps.map((gap) => ({ ...gap, title: byId.get(gap.materialId)?.title ?? "Material excluído" })),
        trimmed: doc.trimmed,
        contradictions: doc.contradictions.map((row) => ({ ...row, swapped: doc.swapped.includes(row.id) })),
        outdated: config.materials.filter((row) => byId.has(row.materialId) && byId.get(row.materialId)!.current !== row.version).length,
        ...cost,
        finishedAt: iso(doc.finishedAt),
        reviewedAt: iso(doc.reviewedAt),
    }
}

/** A versão atual de cada material escolhido; os que não existem mais saem. */
export async function configOf(campaignId: string, input: StructureStartInput): Promise<StructureConfig> {
    const docs = await materials().find({ campaignId, _id: { $in: input.materials }, movedTo: { $exists: false } }).toArray()
    const current = await versions().find({ campaignId, $or: [{ _id: "" }, ...docs.map((doc) => ({ material: doc._id, version: doc.current }))] }, { projection: { material: 1, version: 1 } }).toArray()
    const byMaterial = new Map(current.map((row) => [row.material, row]))
    return {
        ...input,
        materials: [...new Set(input.materials)].flatMap((materialId) => {
            const row = byMaterial.get(materialId)
            return row ? [{ materialId, versionId: row._id, version: row.version! }] : []
        }),
    }
}

/* ------------------------------------------------------------------ estimativa */

/** Tamanho comum de cada pedido depois da leitura, enquanto não há gasto real. */
const STEP_TOKENS = { input: 30_000, output: 5000 }
const READ_OUTPUT = 3000
/** Elenco e capítulos comuns, enquanto não há uma proposta para medir. */
const USUAL = { castGroups: 3, chapters: 9 }

/** Chamadas e custo previstos. As leituras já feitas não contam: o mesmo pedido não é pago de novo. */
export async function estimateStructure(master: Master, input: StructureStartInput): Promise<StructureEstimateDto> {
    const { campaignId } = master
    const [{ settings }, config] = await Promise.all([loadCampaignStructurer(), configOf(campaignId, input)])
    const { blocks } = await loadBlocks(campaignId, config, await loadSources(campaignId, config))
    const instructions = readInstructions(settings.structurer.instructions)
    const requests = blocks.map((block) => readPrompt(block)).map((prompt) => ({ id: stageId(campaignId, "read", { instructions, prompt }), size: instructions.length + prompt.length }))
    const known = new Set((await structureStages().find({ _id: { $in: requests.map((row) => row.id) } }, { projection: { _id: 1 } }).toArray()).map((row) => row._id))
    const reads = requests.filter((row) => !known.has(row.id))
    // No modo Fiel, cada resposta passa por mais um pedido, que a confere com as fontes.
    const steps = (2 + USUAL.castGroups + Math.ceil((config.chapters ?? USUAL.chapters) / 3)) * (config.freedom === "faithful" ? 2 : 1)
    const calls = reads.length + steps
    const requested = [...reads.map((row) => ({ input: Math.ceil(row.size / CHARS_PER_TOKEN), output: READ_OUTPUT })), ...Array.from({ length: steps }, () => STEP_TOKENS)]
    return { calls, usd: (await priceOf(settings, [requested]))[0] ?? null }
}
