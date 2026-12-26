import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { DomainError } from "@/lib/api/route"
import { plannedChapters } from "../../format/view"
import { materials, parts, versions, type PartDoc } from "../../models/materials"
import { structures, type StructureConfig, type StructureDoc } from "../../models/structure"
import { STRUCTURE_FAILURES, STRUCTURE_STAGES } from "../../structure/constants"
import { planCalls } from "../../structure/calls"
import type { StructureDto, StructureEstimateDto, StructureItemDto, StructureRecordDto, StructureRunDto } from "../../structure/dto"
import type { StructureStartInput } from "../../structure/schema"
import { effective, type Segment, type StructureContent } from "../../structure/types"
import { loadRecords } from "../analysis/records"
import { journalLinkTargets } from "../journal/markdown"
import type { Master } from "../materials/access"
import { loadPlanning } from "../defaults"
import { houseRulesOf } from "../plan/house-rules"
import { excerptOf } from "../world/records"
import { loadBlocks, loadSources } from "./blocks"
import { CHARS_PER_TOKEN, costDto, paidRows, priceOf } from "./costs"
import { settleBudget } from "./capacity"
import { estimateCast, estimateReads } from "./estimate"
import { loadItems, settleItem, type StoredItem } from "./items"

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
    const [doc, stored, ai, planning] = await Promise.all([structures().findOne({ _id: campaignId }), loadItems(campaignId), structurerAvailability(settings), loadPlanning(campaignId)])
    const base = { campaignId, canEdit: master.status === "active", ai: { available: ai.available, reason: ai.available ? null : STRUCTURE_FAILURES.unavailable }, planning }
    if (!doc) return { ...base, run: null, items: [], records: [], sources: { titles: {}, labels: {} } }

    const records = await loadRecords(campaignId, null)
    const own = new Set(stored.map((item) => item.id))
    const items = stored.map((item) => settleItem(item, records, own))
    const wanted = new Set(items.flatMap((item) => [...item.options, ...(item.target ? [item.target] : [])]))
    const cited = new Set(items.flatMap((item) => [...idsOf(effective(item)), ...idsOf(item.update ?? {}), ...(item.applied ? [item.applied.entryId] : [])]))
    const contents = items.flatMap((item) => [item.machine, item.edit ?? {}, item.update ?? {}])
    const refs = [...contents.flatMap(segmentsOf), ...doc.contradictions.flatMap((row) => [row.kept, row.dropped]), ...(doc.missing ?? []).flatMap((row) => [...row.segments, ...(row.unchecked ?? [])]), ...(doc.cuts ?? []).flatMap((cut) => cut.segments)].flatMap((segment) => segment.sources)
    return {
        ...base,
        run: await runDto(doc, own),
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

async function runDto(doc: StructureDoc, own: ReadonlySet<string>): Promise<StructureRunDto> {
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
        oneShot: config.oneShot ?? null,
        time: config.oneShot ? { sessions: config.oneShot.sessions, minutes: config.oneShot.minutes, ...doc.time } : null,
        cuts: (doc.cuts ?? []).map(({ id, kind, title, reason, minutes, segments }) => ({ id, kind, title, reason, minutes, segments })),
        gaps: doc.gaps.map((gap) => ({ ...gap, title: byId.get(gap.materialId)?.title ?? "Material excluído" })),
        trimmed: doc.trimmed,
        missing: (doc.missing ?? []).map(({ id, kind, name, segments, unchecked = [] }) => ({ id, kind, name, segments, unchecked })),
        doubts: (doc.doubts ?? []).filter((row) => own.has(row.a) && own.has(row.b)).map(({ id, a, b, reason }) => ({ id, a, b, reason })),
        contradictions: doc.contradictions.map((row) => ({ ...row, swapped: doc.swapped.includes(row.id) })),
        outdated: config.materials.filter((row) => byId.has(row.materialId) && byId.get(row.materialId)!.current !== row.version).length,
        ...cost,
        finishedAt: iso(doc.finishedAt),
        reviewedAt: iso(doc.reviewedAt),
    }
}

/** A versão atual de cada material escolhido; os que não existem mais saem. O formato e o previsto vêm da campanha, nunca da tela. */
export async function configOf(campaignId: string, { time, ...input }: StructureStartInput): Promise<StructureConfig> {
    const { format, defaults } = await loadPlanning(campaignId)
    if (time && format !== "one_shot") throw new DomainError(409, "Esta campanha não é mais uma one-shot. Confira o formato e tente de novo.", "INVALID_STATE")
    const docs = await materials().find({ campaignId, _id: { $in: input.materials }, movedTo: { $exists: false } }).toArray()
    const current = await versions().find({ campaignId, $or: [{ _id: "" }, ...docs.map((doc) => ({ material: doc._id, version: doc.current }))] }, { projection: { material: 1, version: 1 } }).toArray()
    const byMaterial = new Map(current.map((row) => [row.material, row]))
    return {
        ...input,
        chapters: input.chapters ?? plannedChapters(format),
        ...(format === "one_shot" ? { oneShot: { ...defaults, ...time } } : {}),
        materials: [...new Set(input.materials)].flatMap((materialId) => {
            const row = byMaterial.get(materialId)
            return row ? [{ materialId, versionId: row._id, version: row.version! }] : []
        }),
    }
}

/* ------------------------------------------------------------------ estimativa */

/** Tamanho comum das respostas, enquanto não há gasto real, e do que acompanha os fatos em cada pedido. */
const STEP = { output: 5000, frame: 12_000 }

/** Chamadas e custo previstos. As leituras já feitas não contam: o mesmo pedido não é pago de novo. */
export async function estimateStructure(master: Master, input: StructureStartInput): Promise<StructureEstimateDto> {
    const { campaignId } = master
    const [{ settings }, config] = await Promise.all([loadCampaignStructurer(), configOf(campaignId, input)])
    const own = settings.structurer.instructions
    const [{ blocks }, budget] = await Promise.all([loadSources(campaignId, config).then((sources) => loadBlocks(campaignId, config, sources)), settleBudget(undefined, settings)])
    const { reads, size, known, unread } = await estimateReads(campaignId, blocks, own, "read")
    const facts = size.facts
    const chars = size.chars + config.idea.length + config.houseRules.length
    const { stages, total } = planCalls({ facts, chars }, budget, { chapters: config.chapters, faithful: config.freedom === "faithful", cast: estimateCast(known, unread, budget) })
    const count = Object.values(stages).reduce((sum, row) => sum + row, 0)
    // Cada fato passa pelo levantamento e pela ficha dele; a história e os capítulos leem o conjunto, resumido quando não cabe.
    const each = Math.ceil((chars * 2 + 2 * Math.min(chars, budget.facts) + count * STEP.frame) / CHARS_PER_TOKEN / count)
    const requested = [...reads, ...Array.from({ length: total }, () => ({ input: each, output: STEP.output }))]
    return { calls: reads.length + total, usd: (await priceOf(settings, [requested]))[0] ?? null }
}
