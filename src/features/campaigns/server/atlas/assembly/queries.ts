import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { DomainError } from "@/lib/api/route"
import { ASSEMBLY_LIMITS as L, PAID_FAILURES, readingFailure } from "../../../atlas/assembly-schema"
import type { AssemblyDto, AssemblyEstimateDto, AssemblyReviewDto } from "../../../atlas/types"
import { AtlasNodes } from "../../../models/atlas"
import { assemblies, atlasPages, placements, type AtlasPageDoc, type PlacementDoc } from "../../../models/atlas-assembly"
import { JournalEntries } from "../../../models/journal"
import { STRUCTURE_FAILURES } from "../../../structure/constants"
import type { Master } from "../../materials/access"
import { sha256 } from "../../materials/job"
import { loadInspector } from "../../scene-prep/inspect"
import { costSum, paidRows, priceOf } from "../../structure/costs"
import { ASSEMBLY_ORIGIN } from "./job"
import { resumeAssembly } from "./recovery"
import type { Confirmation } from "./request"
import { pendingReading, textKey, textRequests } from "./stages"
import { mapKey, readingPrice } from "./vision"

/** Leituras da montagem do atlas (DND-155), só para o dono. Posse, trechos lidos e estado interno não saem do servidor. */

export async function readAssembly(master: Master): Promise<AssemblyDto> {
    const { campaignId } = master
    const [doc, rows, pages, nodes, entries, { settings }, inspector, paid] = await Promise.all([
        assemblies().findOne({ _id: campaignId }),
        placements().find({ campaignId, "doubts.0": { $exists: true } }).sort({ _id: 1 }).toArray(),
        atlasPages().find({ campaignId, state: { $in: ["doubt", "failed", "sent"] } }, { projection: { reading: 0 } }).sort({ materialId: 1, page: 1 }).toArray(),
        AtlasNodes.find({ campaignId }).select("entryId").lean(),
        JournalEntries.find({ campaignId, deletedAt: null, kind: "location" }).select("draft.title").lean(),
        loadCampaignStructurer(),
        loadInspector(),
        paidRows(ASSEMBLY_ORIGIN, campaignId),
    ])
    const text = (await structurerAvailability(settings)).available
    const running = doc?.state === "running"
    if (running) void resumeAssembly(campaignId).catch(() => undefined)
    const titles = new Map(entries.map((entry) => [String(entry._id), entry.draft.title]))
    const placed = new Map(nodes.map((node) => [node.entryId, String(node._id)]))
    return {
        canEdit: master.status === "active",
        state: doc?.state ?? null,
        revision: doc?.revision ?? 0,
        progress: doc?.progress ?? { stage: "places", done: 0, total: 0 },
        failure: doc?.state === "failed" ? STRUCTURE_FAILURES[doc.failure ?? "internal"] : null,
        ai: { text, vision: inspector.available },
        left: doc?.left ?? { places: 0, maps: 0, texts: 0 },
        review: [...rows.flatMap((row) => doubtsDto(row, titles, placed)), ...pages.filter((page) => page.state !== "sent" || !running).map((page) => pageDto(page, titles, placed))],
        cost: costSum(paid),
        finishedAt: doc?.finishedAt ? new Date(doc.finishedAt).toISOString() : null,
    }
}

function doubtsDto({ entryId, doubts }: PlacementDoc, titles: ReadonlyMap<string, string>, placed: ReadonlyMap<string, string>): AssemblyReviewDto[] {
    const title = titles.get(entryId)
    // O registro foi excluído do diário: não há o que revisar.
    if (title === undefined) return []
    const entryOf = new Map([...placed].map(([entry, id]) => [id, entry]))
    return doubts.flatMap((doubt): AssemblyReviewDto[] => {
        const common = { id: `${entryId}|${doubt.key}`, title, entryId }
        if (doubt.kind === "parent") return placed.has(entryId) ? [{ ...common, kind: "parent", reason: doubt.reason, options: optionsDto(doubt.options, titles, placed) }] : []
        if (doubt.kind !== "point") return [{ ...common, kind: doubt.kind }]
        const holder = titles.get(entryOf.get(doubt.nodeId) ?? "")
        return holder === undefined ? [] : [{ ...common, kind: "point", placeId: doubt.nodeId, placeTitle: holder, read: doubt.name, point: doubt.point }]
    })
}
const optionsDto = (ids: readonly string[], titles: ReadonlyMap<string, string>, placed: ReadonlyMap<string, string>) => ids.flatMap((entryId) => (placed.has(entryId) && titles.has(entryId) ? [{ entryId, title: titles.get(entryId)! }] : []))

function pageDto(page: Omit<AtlasPageDoc, "reading">, titles: ReadonlyMap<string, string>, placed: ReadonlyMap<string, string>): AssemblyReviewDto {
    const failure = page.state === "sent" ? "interrupted" : page.state === "failed" ? (page.failure ?? "internal") : null
    const { _id, materialId, version, page: number, label, name } = page
    return {
        id: `page|${_id}`,
        kind: "map",
        title: [page.title, label].filter(Boolean).join(", "),
        source: { materialId, version, page: number },
        options: optionsDto([...new Set([...(page.entryId ? [page.entryId] : []), ...page.options])], titles, placed),
        name,
        failure: failure && readingFailure(failure),
        charged: !!failure && PAID_FAILURES.includes(failure),
    }
}

/** O que uma montagem faria agora. `reference` muda com qualquer coisa que mude o que iria para a IA, ou quem a leria. */
async function workOf(campaignId: string) {
    const [{ settings }, inspector, doc] = await Promise.all([loadCampaignStructurer(), loadInspector(), assemblies().findOne({ _id: campaignId }, { projection: { scenes: 1 } })])
    const pending = await pendingReading(campaignId, doc?.scenes ?? [])
    const queued = (await atlasPages().find({ campaignId, state: "queued" }, { projection: { _id: 1 } }).sort({ _id: 1 }).toArray()).map((row) => row._id)
    const maps = inspector.available ? Math.min(L.maps, queued.length + pending.unread.length) : 0
    const { instructions, provider, model } = settings.structurer
    const requests = textRequests(instructions, pending)
    const digests = (rows: readonly { id: string; digest: string }[]) => rows.map(({ id, digest }) => [id, digest])
    const reference = sha256(JSON.stringify([instructions, provider, model, pending.book, digests(pending.fresh), digests(pending.scenes), pending.pages.map((page) => [page.materialId, page.version, page.page]), maps && [inspector.settings.provider, inspector.settings.model, queued, pending.unread]]))
    const texts = [...pending.fresh, ...pending.scenes, ...pending.pages].map((row) => textKey(settings, pending.book, row.item))
    const approved = [...texts, ...(maps ? [...queued, ...pending.unread].map((id) => mapKey(inspector.settings, id)) : [])]
    return { settings, inspector, pending, requests, maps, approved, reference, pages: pending.pages.length + pending.back.length + queued.length, calls: requests.length + maps }
}

/** O que uma montagem faria agora e quanto custaria. Nada é chamado nem gravado. */
export async function estimateAssembly({ campaignId }: Master): Promise<AssemblyEstimateDto> {
    const { settings, inspector, pending, requests, maps, reference, pages, calls } = await workOf(campaignId)
    const [text, reading] = await Promise.all([requests.length ? priceOf(settings, [requests]).then(([usd]) => usd ?? null) : 0, maps ? readingPrice(inspector.settings) : 0])
    return { places: pending.fresh.length, scenes: pending.scenes.length, pages, maps, calls, usd: text === null || reading === null ? null : text + reading * maps, reference }
}

/** O que o mestre confirmou ainda é o que seria pago? Se não for, ele recebe a estimativa de agora, e nada começa. A lista vai com a montagem: o que mudar até a hora de ler fica fora. */
export async function requireEstimate(master: Master, reference: string | null): Promise<Confirmation> {
    const work = await workOf(master.campaignId)
    if (reference !== null && work.calls && work.reference !== reference) throw new DomainError(409, "O que a IA vai ler mudou desde a estimativa. Confira o custo de agora e confirme de novo.", "ESTIMATE_CHANGED", await estimateAssembly(master))
    return { maps: work.maps, approved: work.approved, resend: true }
}

/** O que a decisão sobre uma página autoriza: a leitura dela, se ainda não houver uma. */
export const confirmPage = async (page: Pick<AtlasPageDoc, "_id" | "reading">): Promise<Confirmation> => ({ maps: page.reading ? 0 : 1, approved: page.reading ? [] : [mapKey((await loadInspector()).settings, page._id)], resend: false })
