import { AiConsumption } from "@/lib/db/models/AiConsumption"
import { loadMaterialReader, readerAvailability } from "@/features/ai/server/material-reader"
import { loadSessionTranscription, transcriptionAvailability } from "@/features/ai/server/session-transcription"
import { FAILURE_LABELS, MATERIAL_LIMITS, MATERIAL_PRIORITIES, type MaterialPriority } from "../../materials/constants"
import type { ConflictDto, ConflictSideDto, EstimateDto, MarkDto, MaterialDetailDto, MaterialDto, MaterialsDto, PartDto, PartSummaryDto, VersionDetailDto, VersionDto } from "../../materials/types"
import { conflicts, marks, materials, parts, versions, type ConflictDoc, type ConflictSide, type MarkDoc, type MaterialDoc, type PartDoc, type VersionDoc } from "../../models/materials"
import { materialMissing, type Master } from "./access"
import { usedBytes } from "./uploads"

/** Leituras do mestre. Os DTOs são montados campo a campo: chave do storage, hash e endereço original nunca saem do servidor. */
const READING = "campaign-material-reading"
const SPEECH = "campaign-material-transcription"
const ORIGINS = [READING, SPEECH, "campaign-material-review"]
const SPEECH_UNAVAILABLE = "A transcrição de áudios está desligada ou sem conexão. Peça a quem administra o Dndicas para conferir em Integrações › Agentes."
type Cost = NonNullable<VersionDto["cost"]>

async function costsOf(ids: string[]): Promise<Map<string, Cost>> {
    if (!ids.length) return new Map()
    const rows = await AiConsumption.aggregate<{ _id: string; usd: number; unknown: number; calls: number }>([
        { $match: { origin: { $in: ORIGINS }, subject: { $in: ids } } },
        { $set: { price: { $ifNull: ["$costUsd", "$listCost.usd"] } } },
        { $group: { _id: "$subject", usd: { $sum: "$price" }, unknown: { $sum: { $cond: [{ $eq: [{ $ifNull: ["$price", null] }, null] }, 1, 0] } }, calls: { $sum: 1 } } },
    ])
    return new Map(rows.map((row) => [row._id, { usd: row.unknown ? null : row.usd, calls: row.calls }]))
}

const iso = (at: number) => new Date(at).toISOString()
export function versionDto(doc: VersionDoc, costs: ReadonlyMap<string, Cost>): VersionDto {
    return {
        id: doc._id,
        version: doc.version ?? 0,
        kind: doc.kind,
        name: doc.name,
        size: doc.size,
        state: doc.state,
        step: doc.state === "reading" ? doc.phase : null,
        failure: doc.failure ?? null,
        origin: doc.origin,
        address: doc.address ?? null,
        // Enquanto as partes não estão todas gravadas, o total é o do arquivo.
        counts: { ...doc.counts, total: Math.max(doc.counts.total, doc.total) },
        pending: doc.state === "waiting" ? doc.pending : null,
        cost: costs.get(doc._id) ?? null,
        skipped: doc.skipped,
        skippedCounts: doc.skippedCounts ?? {},
        createdAt: iso(doc.createdAt),
        readAt: doc.readAt ? iso(doc.readAt) : null,
    }
}

function materialDto(doc: MaterialDoc, own: VersionDoc[], titles: ReadonlyMap<string, string>, costs: ReadonlyMap<string, Cost>): MaterialDto | null {
    const sorted = [...own].sort((a, b) => b.version! - a.version!)
    const current = sorted.find((v) => v.version === doc.current) ?? sorted[0]
    if (!current) return null
    const newest = sorted[0]!
    // Pronta e não escolhida é só histórico; em leitura, à espera ou com falha, o mestre precisa ver.
    const next = newest.version! > current.version! && newest.state !== "ready" ? newest : null
    return {
        id: doc._id,
        title: doc.title,
        folder: doc.folder,
        kind: current.kind,
        category: doc.category,
        categoryBy: doc.categoryBy,
        priority: doc.priority,
        priorityBy: doc.priorityBy,
        revision: doc.revision,
        current: versionDto(current, costs),
        next: next && versionDto(next, costs),
        versions: sorted.length,
        similar: doc.similar && titles.has(doc.similar) ? { id: doc.similar, title: titles.get(doc.similar)! } : null,
        updatedAt: iso(doc.updatedAt),
    }
}
export const LISTED = { state: { $nin: ["uploading", "removing"] as VersionDoc["state"][] } }

export async function listMaterials(master: Master): Promise<MaterialsDto> {
    const { campaignId } = master
    const [docs, all, bytes, { settings }, open, speech] = await Promise.all([
        materials().find({ campaignId, movedTo: { $exists: false } }).sort({ createdAt: -1 }).toArray(),
        versions().find({ campaignId, material: { $exists: true }, ...LISTED }, { projection: { sketch: 0, outline: 0 } }).toArray(),
        usedBytes(campaignId),
        loadMaterialReader(),
        visibleConflicts(campaignId),
        loadSessionTranscription().then((loaded) => transcriptionAvailability(loaded.settings.transcription)),
    ])
    const [costs, ai] = await Promise.all([costsOf(all.map((v) => v._id)), readerAvailability(settings)])
    const titles = new Map(docs.map((doc) => [doc._id, doc.title]))
    return {
        campaignId,
        canEdit: master.status === "active",
        items: docs.flatMap((doc) => materialDto(doc, all.filter((v) => v.material === doc._id), titles, costs) ?? []),
        conflicts: open.filter((row) => !row.decision).length,
        usage: { bytes, limit: MATERIAL_LIMITS.campaignBytes },
        ai: { available: ai.available, reason: ai.available ? null : FAILURE_LABELS.unavailable, speech: { available: speech.available, reason: speech.available ? null : SPEECH_UNAVAILABLE }, automaticPages: settings.automaticPages, automaticMinutes: settings.automaticMinutes },
    }
}

/** Referência antiga a um material juntado a outro: abre a mesma leitura no destino. */
export async function resolveMaterial(master: Pick<Master, "campaignId">, id: string, version?: number): Promise<{ material: MaterialDoc; version?: number; moved: MaterialDoc["movedTo"] | null }> {
    const material = await materials().findOne({ _id: id, campaignId: master.campaignId })
    if (!material) throw materialMissing()
    if (!material.movedTo) return { material, version, moved: null }
    const target = await resolveMaterial(master, material.movedTo.materialId, material.movedTo.version)
    return { ...target, moved: material.movedTo }
}
export async function versionOf(master: Pick<Master, "campaignId">, id: string, number: number) {
    const { material, version } = await resolveMaterial(master, id, number)
    const doc = await versions().findOne({ material: material._id, version: version!, campaignId: master.campaignId, ...LISTED })
    if (!doc) throw materialMissing()
    return { material, doc }
}

export async function readMaterial(master: Master, id: string): Promise<MaterialDetailDto> {
    const { material, moved } = await resolveMaterial(master, id)
    const own = await versions().find({ material: material._id, ...LISTED }, { projection: { sketch: 0, outline: 0 } }).sort({ version: -1 }).toArray()
    const similar = material.similar ? await materials().findOne({ _id: material.similar }) : null
    const costs = await costsOf(own.map((v) => v._id))
    const dto = materialDto(material, own, new Map(similar ? [[similar._id, similar.title]] : []), costs)
    if (!dto) throw materialMissing()
    return { ...dto, history: own.map((v) => versionDto(v, costs)), canEdit: master.status === "active", movedTo: moved ? { materialId: moved.materialId, version: moved.version } : null }
}

const markDto = ({ type, title, level, part, start, target }: MarkDoc): MarkDto => ({ type, title, level, part, start, target })
type Summary = Pick<PartDoc, "n" | "label" | "state" | "method" | "need" | "failure" | "range">
const summaryDto = (part: Summary): PartSummaryDto => ({ part: part.n, label: part.label, state: part.state, method: part.method ?? null, need: part.need ?? null, failure: part.failure ?? null, at: part.range?.start ?? null })

export async function readVersion(master: Master, id: string, number: number): Promise<VersionDetailDto> {
    const { material, doc } = await versionOf(master, id, number)
    const [costs, list, structure] = await Promise.all([
        costsOf([doc._id]),
        parts().find({ version: doc._id }).sort({ n: 1 }).project<Summary>({ n: 1, label: 1, state: 1, method: 1, need: 1, failure: 1, range: 1 }).toArray(),
        marks().find({ version: doc._id }).sort({ order: 1 }).toArray(),
    ])
    return { materialId: material._id, title: material.title, version: versionDto(doc, costs), currentVersion: material.current, parts: list.map(summaryDto), marks: structure.map(markDto) }
}

export async function readPart(master: Master, id: string, number: number, n: number): Promise<PartDto> {
    const { material, doc } = await versionOf(master, id, number)
    const [part, own] = await Promise.all([parts().findOne({ version: doc._id, n }), marks().find({ version: doc._id, part: n }).sort({ order: 1 }).toArray()])
    if (!part) throw materialMissing()
    return { ...summaryDto(part), materialId: material._id, version: doc.version!, kind: part.kind, text: part.text, aiFrom: part.aiFrom ?? null, cut: part.cut ?? 0, overlap: part.overlap ?? 0, lines: part.lines ?? [], row: part.row ?? null, visual: part.visual ?? null, marks: own.map(markDto) }
}

/** Conflitos entre versões atuais: uma versão antiga não contradiz mais nada. */
async function visibleConflicts(campaignId: string) {
    const rows = await conflicts().find({ campaignId }).sort({ createdAt: -1 }).limit(500).toArray()
    if (!rows.length) return []
    const { currentVersions } = await import("./review")
    const current = await currentVersions(campaignId)
    return rows.filter((row) => current.has(row.a.version) && current.has(row.b.version))
}
const rank = (priority: MaterialPriority) => MATERIAL_PRIORITIES.indexOf(priority)

export async function listConflicts(master: Master): Promise<ConflictDto[]> {
    const rows = await visibleConflicts(master.campaignId)
    const sides = rows.flatMap((row) => [row.a, row.b])
    const [docs, list, labels] = await Promise.all([
        materials().find({ _id: { $in: sides.map((side) => side.material) } }).toArray(),
        versions().find({ _id: { $in: sides.map((side) => side.version) } }).project<{ _id: string; version: number }>({ version: 1 }).toArray(),
        parts().find({ _id: { $in: sides.map((side) => `${side.version}:${side.part}`) } }).project<{ _id: string; label: string }>({ label: 1 }).toArray(),
    ])
    const sideDto = (side: ConflictSide): ConflictSideDto | null => {
        const material = docs.find((doc) => doc._id === side.material)
        const version = list.find((doc) => doc._id === side.version)
        if (!material || !version) return null
        return {
            ref: { materialId: material._id, version: version.version, part: side.part, start: side.start, end: side.end },
            title: material.title,
            label: labels.find((part) => part._id === `${side.version}:${side.part}`)?.label ?? "",
            quote: side.quote,
            priority: material.priority,
        }
    }
    const dto = (row: ConflictDoc): ConflictDto[] => {
        const [a, b] = [sideDto(row.a), sideDto(row.b)]
        if (!a || !b) return []
        const gap = rank(a.priority) - rank(b.priority)
        return [{ id: row._id, topic: row.topic, a, b, suggestion: gap < 0 ? "a" : gap > 0 ? "b" : null, decision: row.decision ?? null, revision: row.revision }]
    }
    return rows.flatMap(dto).sort((a, b) => Number(!!a.decision) - Number(!!b.decision))
}

/** Tokens de uma página comum: a imagem na entrada e o texto copiado na saída. Só vale enquanto não há gasto real. */
const PAGE_TOKENS = { input: 2000, output: 1200 }
/** Duração média de um trecho enviado à transcrição. */
const CLIP_SECONDS = 25

async function averageCost(origins: string[], provider: string, model: string): Promise<number | null> {
    const rows = await AiConsumption.find({ origin: { $in: origins }, provider, model }).sort({ createdAt: -1 }).limit(50).select("costUsd listCost").lean()
    const known = rows.flatMap((row) => row.costUsd ?? row.listCost?.usd ?? [])
    return known.length >= 3 ? known.reduce((total, usd) => total + usd, 0) / known.length : null
}

/** Quanto custaria ler o que falta. Sem base para calcular, `usd` é nulo: a tela diz "custo indisponível", nunca zero. */
export async function estimateReading(master: Master, ids: string[]): Promise<EstimateDto> {
    const rows = await versions().find({ _id: { $in: ids }, campaignId: master.campaignId, state: "waiting" }).project<Pick<VersionDoc, "pending">>({ pending: 1 }).toArray()
    const pages = rows.reduce((total, row) => total + row.pending.pages, 0)
    const seconds = rows.reduce((total, row) => total + row.pending.seconds, 0)
    const [page, clip] = await Promise.all([pages ? pageCost() : 0, seconds ? clipCost() : 0])
    return { pages, seconds, usd: page === null || clip === null ? null : page * pages + (clip * seconds) / CLIP_SECONDS }
}
async function pageCost(): Promise<number | null> {
    const { provider, model } = (await loadMaterialReader()).settings.reader
    if (!provider || !model) return null
    const real = await averageCost([READING], provider, model)
    if (real !== null) return real
    try {
        const { createStepPricer } = await import("@nandobfer/integracoes/modules/integrations/ia/ai/pricing/server")
        const pricer = await createStepPricer({ provider, model, signal: AbortSignal.timeout(5000) })
        return pricer.price({ input: PAGE_TOKENS.input, noCache: PAGE_TOKENS.input, cacheRead: null, cacheWrite: null, output: PAGE_TOKENS.output, reasoning: null }, new Date()).usd
    } catch {
        return null
    }
}
async function clipCost(): Promise<number | null> {
    const { provider, model } = (await loadSessionTranscription()).settings.transcription
    return provider && model ? averageCost([SPEECH, "campaign-recording-transcription"], provider, model) : null
}
