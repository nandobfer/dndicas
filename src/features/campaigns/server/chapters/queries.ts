import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { CHAPTER_FAILURES, CHAPTER_STAGES } from "../../chapters/constants"
import { levelWarning, type ChapterDto, type ChapterEstimateDto, type ChapterPartDto, type ChapterRunDto, type ChaptersDto, type PartyDto, type ScopeDto } from "../../chapters/dto"
import { impactsOf } from "../../chapters/impacts"
import { takesUpdate } from "../../chapters/preview"
import type { ChapterStartInput } from "../../chapters/schema"
import { effectivePart, updatedPart, type PartContent } from "../../chapters/types"
import { chapterPreps, type ChapterPrepDoc, type ChapterScope } from "../../models/chapters"
import { materials } from "../../models/materials"
import { sessions as recordings } from "../../models/recordings"
import type { PlanContent } from "../../plan/types"
import type { StructureRecordDto } from "../../structure/dto"
import { shotOf } from "../../chapters/timing"
import { loadPlanning, pacingOf } from "../defaults"
import { planTree } from "../../plan/tree"
import type { Master } from "../materials/access"
import { contentOf } from "../plan/plan"
import { settleBudget } from "../structure/capacity"
import { costDto, paidRows, priceOf, type PaidRow } from "../structure/costs"
import { estimateCondensed, estimateReads } from "../structure/estimate"
import { StageError } from "../structure/job"
import { idsOf, segmentsOf, sourcesDto } from "../structure/queries"
import { excerptOf } from "../world/records"
import { chapterMissing } from "./access"
import { buildContext, partyOf } from "./context"
import { contextRoom } from "./fit"
import type { StoredPart } from "./parts"
import { planDocOf } from "./round"
import { chosenScopes, citedScopes, scopeBlocks } from "./scope"
import { TEXTS } from "./stages"
import { chapterState } from "./state"

/** Leituras da preparação de capítulos (DND-129). Os DTOs são montados campo a campo; posse, contexto e estado interno não saem do servidor. */
const ORIGIN = "campaign-chapters"
const iso = (at: number | undefined) => (at ? new Date(at).toISOString() : null)

export async function partyDto(campaignId: string): Promise<PartyDto | null> {
    const levels = (await partyOf(campaignId)).map((row) => row.level)
    return levels.length ? { count: levels.length, from: Math.min(...levels), to: Math.max(...levels) } : null
}

/** Duração comum das últimas sessões gravadas; as muito curtas são testes ou interrupções. */
export async function recentOf(campaignId: string): Promise<ChaptersDto["recent"]> {
    const rows = await recordings()
        .find({ campaignId, open: false, duration: { $gte: 45 * 60_000 } }, { projection: { duration: 1 } })
        .sort({ startedAt: -1 })
        .limit(5)
        .toArray()
    if (!rows.length) return null
    const sorted = rows.map((row) => row.duration).sort((a, b) => a - b)
    return { minutes: Math.max(30, Math.min(720, Math.round(sorted[Math.floor((sorted.length - 1) / 2)]! / 600_000) * 10)), sessions: rows.length }
}

function runDto(doc: ChapterPrepDoc, paid: readonly PaidRow[], running: ReadonlySet<string>): ChapterRunDto {
    return {
        chapterId: doc._id,
        revision: doc.revision,
        state: doc.state,
        failure: doc.state === "failed" && doc.failure ? CHAPTER_FAILURES[doc.failure] : null,
        progress: doc.progress,
        batch: doc.batch,
        waiting: doc.state === "running" && !doc.context ? doc.waits.filter((id) => running.has(id)) : [],
        alone: doc.alone,
        redoing: doc.state === "running" ? (doc.redo?.part ?? null) : null,
        ...costDto(paid.filter((row) => row._id.owner === doc._id), doc.round, CHAPTER_STAGES),
        startedAt: iso(doc.startedAt)!,
        finishedAt: iso(doc.finishedAt),
        appliedAt: iso(doc.appliedAt),
    }
}
/** Quem ainda corre em cada lote. */
const runningIn = (docs: readonly Pick<ChapterPrepDoc, "_id" | "state" | "batch">[], batch: string) => new Set(docs.filter((doc) => doc.state === "running" && doc.batch === batch).map((doc) => doc._id))

export async function readChapters(master: Master): Promise<ChaptersDto> {
    const { campaignId } = master
    const { settings } = await loadCampaignStructurer()
    const [ai, plan, docs, paid, party, recent] = await Promise.all([
        structurerAvailability(settings),
        planDocOf(campaignId),
        chapterPreps().find({ campaignId }).sort({ startedAt: 1, _id: 1 }).toArray(),
        paidRows(ORIGIN, campaignId),
        partyDto(campaignId),
        recentOf(campaignId),
    ])
    const alive = new Set(contentOf(plan).nodes.map((node) => node.id))
    return {
        campaignId,
        canEdit: master.status === "active",
        ai: { available: ai.available, reason: ai.available ? null : CHAPTER_FAILURES.unavailable },
        ...(await pacingOf(campaignId, plan?.pacing)),
        planning: await loadPlanning(campaignId),
        recent,
        party,
        runs: docs.filter((doc) => alive.has(doc._id)).map((doc) => runDto(doc, paid, runningIn(docs, doc.batch))),
    }
}

export async function scopeDtos(campaignId: string, scopes: readonly ChapterScope[]): Promise<ScopeDto[]> {
    if (!scopes.length) return []
    const titles = new Map((await materials().find({ campaignId, _id: { $in: scopes.map((row) => row.materialId) } }, { projection: { title: 1 } }).toArray()).map((row) => [row._id, row.title]))
    return scopes.map(({ materialId, version, from, to }) => ({ materialId, version, from, to, title: titles.get(materialId) ?? "Material excluído" }))
}

const partDto = ({ machine, edit, update, take: _take, last: _last, applied, ...part }: StoredPart, place: ChapterPartDto["place"]): ChapterPartDto => {
    const whole = { ...part, machine, edit, update, take: _take, last: _last }
    const changed = Boolean(edit && Object.keys(edit).length)
    return {
        ...part,
        place,
        content: effectivePart({ machine, edit }),
        original: changed ? machine : null,
        update: update ? updatedPart({ machine, edit, update }) : null,
        takes: takesUpdate(whole, place),
        entryId: applied?.entryId ?? null,
    }
}

/** Tudo o que um texto da proposta cita. */
export const citedIn = (content: Partial<PartContent>): string[] => [...idsOf({ ...content, conditions: [...(content.conditions ?? []), ...(content.ways ?? [])] }), ...(content.ways ?? []).flatMap((way) => way.entry ?? []), ...(content.entry ? [content.entry] : []), ...(content.participants ?? [])]

export async function readChapter(master: Master, chapterId: string): Promise<ChapterDto> {
    const { campaignId } = master
    const [doc, plan] = await Promise.all([chapterPreps().findOne({ _id: chapterId, campaignId }), planDocOf(campaignId)])
    const content = contentOf(plan)
    const chapter = content.nodes.find((node) => node.id === chapterId)
    if (!doc || chapter?.kind !== "chapter") throw chapterMissing()
    const [state, paid, mates] = await Promise.all([chapterState(doc, content), paidRows(ORIGIN, campaignId), chapterPreps().find({ campaignId, batch: doc.batch }, { projection: { state: 1, batch: 1 } }).toArray()])
    const { parts, places, records, units, options, chosen, estimates, preview } = state

    const wanted = new Set(parts.flatMap((part) => [...part.options, ...(part.target ? [part.target] : [])]))
    const chapters = planTree(content).childrenOf(null).filter((node) => node.kind === "chapter")
    const contents = parts.flatMap((part) => [part.machine, part.edit ?? {}, part.update ?? {}])
    const cited = new Set([...contents.flatMap(citedIn), ...parts.flatMap((part) => part.applied?.entryId ?? [])])
    // Só o que está na proposta: o que o mestre recusou não pede nada de ninguém.
    const alive = parts.filter((part) => part.status !== "rejected" && places.get(part.id) !== "removed")
    const used = new Set(alive.flatMap((part) => [...citedIn(effectivePart(part)), part.applied?.entryId ?? "", part.target?.startsWith("entry:") ? part.target.slice(6) : ""]))
    const materialTitles = new Map((await materials().find({ campaignId, _id: { $in: doc.gaps.map((gap) => gap.materialId) } }, { projection: { title: 1 } }).toArray()).map((row) => [row._id, row.title]))
    return {
        campaignId,
        canEdit: master.status === "active",
        planRevision: plan!.revision,
        title: chapter.title,
        run: runDto(doc, paid, runningIn(mates, doc.batch)),
        config: { minutes: doc.config.minutes, pace: doc.config.pace, freedom: doc.config.freedom, guidance: doc.config.guidance, scopes: await scopeDtos(campaignId, doc.config.scopes) },
        oneShot: doc.config.oneShot ?? null,
        ends: { first: chapters[0]?.id === chapterId, last: chapters.at(-1)?.id === chapterId },
        planning: await loadPlanning(campaignId),
        gaps: doc.gaps.map((gap) => ({ ...gap, title: materialTitles.get(gap.materialId) ?? "Material excluído" })),
        trimmed: doc.trimmed,
        parts: parts.map((part) => partDto(part, places.get(part.id)!)),
        units,
        options,
        chosen,
        estimates: Object.fromEntries(estimates),
        preview,
        impacts: impactsOf(content, chapterId, used, state.lived, doc.told),
        records: records.filter((record) => wanted.has(record.id) || (record.entry && cited.has(record.entry.id))).map((record): StructureRecordDto => ({ id: record.id, entryId: record.entry?.id ?? null, kind: record.kind, title: record.title, excerpt: excerptOf(record.entry?.body ?? "", 120) })),
        sources: await sourcesDto(campaignId, contents.flatMap((row) => [...segmentsOf(row), ...(row.ways ?? [])]).flatMap((segment) => segment.sources)),
    }
}

/* ------------------------------------------------------------------ início e estimativa */

/** O capítulo está no plano. */
export function requireChapter(content: PlanContent, chapterId: string) {
    const node = content.nodes.find((row) => row.id === chapterId)
    if (node?.kind !== "chapter") throw chapterMissing()
    return node
}

export async function scopesOf(campaignId: string, content: PlanContent, { id, scopes }: ChapterStartInput["chapters"][number]): Promise<ChapterScope[]> {
    const cited = await citedScopes(campaignId, content, id)
    return scopes ? chosenScopes(campaignId, scopes, cited) : cited
}

/** Pedidos comuns de um capítulo depois da leitura: situações, descobertas, elenco, marcos, minutos e nomes. */
const STEPS = [
    { input: 24_000, output: 5000 },
    { input: 16_000, output: 1200 },
    { input: 24_000, output: 5000 },
    { input: 24_000, output: 5000 },
    { input: 24_000, output: 4000 },
    { input: 3000, output: 800 },
    { input: 3500, output: 1200 },
]
/** No modo Fiel, os textos passam por mais um pedido, que os confere com as fontes. */
const CHECKED = 5
/** Um capítulo que não dá mais para preparar é recusado ao começar; a estimativa só deixa de contar o contexto. */
export const uncounted = (error: unknown) => {
    if (error instanceof StageError) return null
    throw error
}

export async function estimateChapters(master: Master, input: ChapterStartInput): Promise<ChapterEstimateDto> {
    const { campaignId } = master
    const [{ settings }, plan, party] = await Promise.all([loadCampaignStructurer(), planDocOf(campaignId), partyDto(campaignId)])
    const content = contentOf(plan)
    const own = settings.structurer.instructions
    const { format, defaults } = await loadPlanning(campaignId)
    const budget = await settleBudget(undefined, settings)
    const rows = await Promise.all(
        input.chapters.map(async (chapter) => {
            const node = requireChapter(content, chapter.id)
            const scopes = await scopesOf(campaignId, content, chapter)
            const { blocks } = await scopeBlocks(campaignId, scopes)
            const { reads, size } = await estimateReads(campaignId, blocks, own, "scope")
            const config = { ...input, scopes, ...(format === "one_shot" ? { oneShot: shotOf(content, chapter.id, { ...defaults, minutes: input.minutes, ...(input.sessions === undefined ? {} : { sessions: input.sessions }) }) } : {}) }
            // O que a rodada vai levar além do trecho: o contexto da campanha e o que já se sabe do resto dos materiais.
            const context = await buildContext({ _id: chapter.id, campaignId, config }, settings).then(({ context }) => context).catch(uncounted)
            const condensed = context ? estimateCondensed(size, context.sources.facts, TEXTS.map((key) => context[key] ?? ""), contextRoom(budget), budget) : []
            const checks = input.freedom === "faithful" ? STEPS.slice(0, CHECKED).map(({ output }) => ({ input: 12_000 + output, output: 300 })) : []
            return { id: chapter.id, scopes: await scopeDtos(campaignId, scopes), warning: levelWarning(party, node.levels), requests: [...reads, ...condensed, ...STEPS, ...checks] }
        }),
    )
    const prices = await priceOf(settings, rows.map((row) => row.requests))
    return {
        chapters: rows.map(({ requests, ...row }, i) => ({ ...row, calls: requests.length, usd: prices[i] ?? null })),
        calls: rows.reduce((sum, row) => sum + row.requests.length, 0),
        usd: prices.reduce<number | null>((sum, usd) => (sum === null || usd === null ? null : sum + usd), 0),
    }
}

