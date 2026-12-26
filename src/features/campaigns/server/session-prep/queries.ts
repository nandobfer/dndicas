import { withBasePath } from "@/lib/base-path"
import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { isLived } from "../../chapters/sessions"
import type { JournalAttachmentDto } from "../../journal/types"
import type { PrepBlockDto, PrepEstimateDto, PrepRunDto, PrepVersionDetailDto, PrepVersionDto, SessionPrepDto, SessionPrepsDto } from "../../session-prep/dto"
import { PREP_FAILURES, PREP_STAGES } from "../../session-prep/constants"
import type { PrepRef, PrepStartInput } from "../../session-prep/schema"
import { resourcesOf, type TableStock } from "../../session-prep/resources"
import { placeOf, timingOf } from "../../session-prep/timing"
import { refsOf, textsOf, type PrepBlock } from "../../session-prep/types"
import { effectiveScript, targetOf } from "../../session-routes/effective"
import { PLANNED, type Route, type RouteScript, type ScriptScene } from "../../session-routes/types"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { materials, versions } from "../../models/materials"
import { Assets } from "../../models/media"
import { Scenes } from "../../models/scenes"
import { bodyImages } from "../../journal/blocks"
import type { PlanPacing } from "../../chapters/types"
import { sessionBlocks, sessionPreps, type PrepConfig, type SessionPrepDoc, type SessionVersionDoc } from "../../models/session-prep"
import { planTree } from "../../plan/tree"
import { contextRoom } from "../chapters/fit"
import { partyDto, recentOf, scopeDtos, uncounted } from "../chapters/queries"
import { planDocOf } from "../chapters/round"
import { scopeBlocks } from "../chapters/scope"
import { catalogImages, catalogNames } from "../journal/catalog"
import { mentionDtos } from "../journal/dto"
import { journalLinkTargets } from "../journal/markdown"
import { loadViewer } from "../journal/visibility"
import { loadPlanning, pacingOf } from "../defaults"
import type { Master } from "../materials/access"
import { LISTED } from "../materials/queries"
import { castPlaces } from "../cast/places"
import { houseRulesOf } from "../plan/house-rules"
import { contentOf } from "../plan/plan"
import { settleBudget } from "../structure/capacity"
import { costDto, paidRows, priceOf, type PaidRow } from "../structure/costs"
import { estimateCondensed, estimateReads } from "../structure/estimate"
import { sourcesDto } from "../structure/queries"
import { requireOpenSession, requireSession, isPlayed } from "./access"
import { scenesOf } from "./blocks"
import { scopesOf } from "./commands"
import { buildContext } from "./context"
import { TEXTS } from "./stages"
import { listPrepVersions, loadPrepVersion, readScript } from "./versions"
import { hasHappened } from "../../plan/view"
import { livedEntries } from "../plan/facts"
import { briefOf, routeOf, routesIn } from "../session-routes/access"

/** Leituras da preparação de sessões (DND-130), montadas campo a campo; posse, contexto e estado interno não saem do servidor. */
const ORIGIN = "campaign-sessions"
const iso = (at: number | undefined) => (at ? new Date(at).toISOString() : null)

function runDto(doc: SessionPrepDoc, paid: readonly PaidRow[], running: ReadonlySet<string>): PrepRunDto {
    const active = doc.state === "running"
    return {
        sessionId: doc._id,
        revision: doc.revision,
        state: doc.state,
        failure: doc.state === "failed" && doc.failure ? PREP_FAILURES[doc.failure] : null,
        progress: doc.progress,
        manual: doc.round === 0,
        waiting: active && !doc.context ? doc.waits.filter((id) => running.has(id)) : [],
        alone: doc.alone,
        rewriting: active && doc.rewrite ? doc.rewrite.target : null,
        ...costDto(paid.filter((row) => row._id.owner === doc._id), doc.round, PREP_STAGES),
        startedAt: iso(doc.startedAt)!,
        finishedAt: iso(doc.finishedAt),
    }
}
const runningIn = (docs: readonly Pick<SessionPrepDoc, "_id" | "state" | "batch">[], batch: string) => new Set(docs.filter((doc) => doc.state === "running" && doc.batch === batch).map((doc) => doc._id))
export const blockDto = ({ sessionId: _session, home: _home, removed: _removed, ...block }: PrepBlock): PrepBlockDto => block

/** A duração escolhida ao preparar a sessão vale mesmo quando é "Não sei". Sem preparo, ou no roteiro à mão que nasceu sem uma, vale a do plano ou a prevista. */
export const minutesOf = (config: PrepConfig | undefined, pacing: PlanPacing | null) => config?.minutes ?? (config && !config.manual ? null : (pacing?.minutes ?? null))

/** O tempo da sessão no caminho em uso (DND-175). */
function timingIn(script: RouteScript<ScriptScene, PrepBlock>, route: Route, minutes: number | null, oneShot: boolean) {
    const { scenes, blocks } = effectiveScript(script, route)
    return timingOf(scenes.map((scene) => scene.id), blocks, { minutes: targetOf(route, minutes) }, oneShot)
}

export async function readPreps(master: Master): Promise<SessionPrepsDto> {
    const { campaignId } = master
    const { settings } = await loadCampaignStructurer()
    const [ai, plan, docs, paid, party, recent, houseRules, blocks] = await Promise.all([
        structurerAvailability(settings),
        planDocOf(campaignId),
        sessionPreps().find({ campaignId }, { projection: { context: 0 } }).toArray(),
        paidRows(ORIGIN, campaignId),
        partyDto(campaignId),
        recentOf(campaignId),
        houseRulesOf(campaignId),
        sessionBlocks().find({ campaignId, removed: false }, { projection: { sessionId: 1, sceneId: 1, order: 1, locked: 1, "content.kind": 1, "content.required": 1, "content.minutes": 1, "content.ways.sceneId": 1 } }).toArray(),
    ])
    const { pacing, planned } = await pacingOf(campaignId, plan?.pacing)
    const { format } = await loadPlanning(campaignId)
    const routes = await routesIn(campaignId)
    const content = contentOf(plan)
    const tree = planTree(content)
    const lived = await livedEntries(campaignId, content)
    // A leitura da lista não traz o contexto: aqui ele só diz se a sessão já saiu da espera.
    const started = new Set((await sessionPreps().find({ campaignId, context: { $ne: null } }, { projection: { _id: 1 } }).toArray()).map((doc) => doc._id))
    const byId = new Map(docs.map((doc) => [doc._id, doc]))
    // Pela leitura usada, e não pelo material: ele pode ter ganhado outra versão ou sido juntado a outro desde então.
    const used = [...new Set(docs.flatMap((doc) => doc.config.scopes.map((scope) => scope.versionId)))]
    const library = new Map(used.length ? (await versions().find({ campaignId, _id: { $in: used }, ...LISTED }, { projection: { material: 1, version: 1 } }).toArray()).map((row) => [row._id, row]) : [])
    return {
        campaignId,
        canEdit: master.status === "active",
        ai: { available: ai.available, reason: ai.available ? null : PREP_FAILURES.unavailable },
        pacing,
        planned,
        recent,
        party,
        houseRules,
        sessions: tree.sequence.flatMap((node) => {
            const chapter = tree.byId.get(node.parentId ?? "")
            if (node.kind !== "session" || !chapter) return []
            const doc = byId.get(node.id)
            const scenes = scenesOf(content, node.id)
            const own = blocks.filter((block) => (block.sceneId ? scenes.some((scene) => scene.id === block.sceneId) : block.sessionId === node.id))
            const script = { scenes: scenes.map((scene) => ({ ...scene, played: isPlayed(content, scene.id, lived) })), blocks: own.map(({ _id: id, ...block }) => ({ id, ...block })) as unknown as PrepBlock[] }
            const route = routes.get(node.id) ?? PLANNED
            const minutes = minutesOf(doc?.config, pacing)
            const waiting = doc && !started.has(doc._id) ? runningIn(docs, doc.batch) : new Set<string>()
            const last = doc && !doc.config.manual ? doc.config.scopes.map(({ materialId, versionId, version, from, to }) => ({ materialId: library.get(versionId)?.material ?? materialId, version: library.get(versionId)?.version ?? version, from, to, lost: !library.has(versionId) })) : null
            return [{
                id: node.id,
                title: node.title,
                summary: node.summary,
                chapter: { id: chapter.id, title: chapter.title },
                lived: isLived(content, node.id, lived),
                scenes: scenes.length,
                blocks: own.length,
                timing: timingIn(script, route, minutes, format === "one_shot"),
                route: briefOf(route, script, minutes),
                scopes: last?.map(({ lost: _lost, ...scope }) => scope) ?? null,
                lost: (last ?? []).flatMap(({ materialId, version, lost }) => (lost ? [{ materialId, version }] : [])),
                run: doc ? runDto({ ...doc, context: null }, paid, waiting) : null,
            }]
        }),
    }
}

/** O que os textos e as referências citam, com nome: o que foi excluído não vem. */
export async function citedOf(master: Master, blocks: readonly PrepBlock[], extra: readonly string[] = []) {
    const contents = blocks.flatMap((block) => [block.content, ...(block.suggestion ? [block.suggestion, ...(block.suggestion.more ?? [])].map((row) => row.content) : [])])
    const refs = contents.flatMap(refsOf)
    return citedIn(master, contents.flatMap(textsOf), refs, extra)
}
export async function citedIn(master: Master, texts: readonly string[], refs: readonly PrepRef[] = [], extra: readonly string[] = []) {
    const shown = [...new Set(texts.flatMap(bodyImages))]
    const ids = [...new Set([...extra, ...refs.flatMap((ref) => (ref.type === "entry" ? [ref.id] : [])), ...texts.flatMap((text) => journalLinkTargets(text).flatMap((target) => ("entryId" in target ? [target.entryId] : [])))])].filter((id) => /^[a-f0-9]{24}$/.test(id))
    const [viewer, docs, names, assets, thumbnails] = await Promise.all([
        loadViewer(master.campaignId, master.userId),
        ids.length ? JournalEntries.find({ campaignId: master.campaignId, deletedAt: null, _id: { $in: ids } }).select({ kind: 1, visibility: 1, "draft.title": 1, "draft.status": 1, "draft.subject": 1, "draft.attachments": 1, "publication.version": 1 }).lean<JournalEntryDoc[]>() : [],
        catalogNames(refs.flatMap((ref) => (ref.type === "catalog" ? [{ kind: ref.kind, id: ref.id }] : []))),
        shown.length ? Assets.find({ campaignId: master.campaignId, status: "ready", mime: /^image\//, _id: { $in: shown } }).select({ name: 1, mime: 1, thumbnail: 1 }).lean() : [],
        catalogImages([...texts]),
    ])
    const images = assets.map((asset): JournalAttachmentDto => {
        const url = withBasePath(`/api/campaigns/${master.campaignId}/media/${String(asset._id)}`)
        return { id: String(asset._id), name: asset.name, mime: asset.mime, url: `${url}/file`, thumbnailUrl: asset.thumbnail ? `${url}/thumbnail` : null }
    })
    return { docs, entries: await mentionDtos(viewer, docs), catalog: Object.fromEntries([...names].map(([key, row]) => [key, row.name])), images, catalogImages: Object.assign({}, ...thumbnails) as Record<string, string> }
}

export async function stockOf(campaignId: string, docs: readonly JournalEntryDoc[]): Promise<TableStock> {
    const [scenes, images] = await Promise.all([
        Scenes.find({ campaignId }).select({ name: 1 }).limit(300).lean(),
        Assets.find({ campaignId, status: "ready", mime: /^image\// }).select({ name: 1 }).sort({ _id: -1 }).limit(500).lean(),
    ])
    const named = (rows: readonly { _id: unknown; name: string }[]) => rows.map((row) => ({ id: String(row._id), name: row.name }))
    return { scenes: named(scenes), images: named(images), entries: new Map(docs.map((doc) => [String(doc._id), { sheet: Boolean(doc.draft.subject), files: Boolean(doc.draft.attachments?.length) }])) }
}

export async function readPrep(master: Master, sessionId: string): Promise<SessionPrepDto> {
    const { campaignId } = master
    const [doc, plan] = await Promise.all([sessionPreps().findOne({ _id: sessionId, campaignId }), planDocOf(campaignId)])
    const content = contentOf(plan)
    const session = requireSession(content, sessionId)
    const chapter = content.nodes.find((node) => node.id === session.parentId)
    const lived = await livedEntries(campaignId, content)
    const { scenes, blocks: stored } = await readScript(campaignId, sessionId, content)
    const blocks = stored.filter((block) => !block.removed)
    const [paid, mates, cited] = await Promise.all([doc ? paidRows(ORIGIN, campaignId) : [], doc ? sessionPreps().find({ campaignId, batch: doc.batch }, { projection: { state: 1, batch: 1 } }).toArray() : [], citedOf(master, blocks, scenes.flatMap((scene) => scene.involved))])
    const stock = { ...(await stockOf(campaignId, cited.docs)), cast: await castPlaces(campaignId, sessionId) }
    const gaps = doc?.gaps ?? []
    const titles = new Map((await materials().find({ campaignId, _id: { $in: gaps.map((gap) => gap.materialId) } }, { projection: { title: 1 } }).toArray()).map((row) => [row._id, row.title]))
    const { pacing } = await pacingOf(campaignId, plan?.pacing)
    const { format, defaults } = await loadPlanning(campaignId)
    const config = { ...(doc?.config ?? { pace: pacing?.pace ?? "normal", freedom: "balanced" as const, guidance: "", scopes: [] }), minutes: minutesOf(doc?.config, pacing) }
    const route = await routeOf(campaignId, sessionId)
    const script = { scenes: scenes.map((scene) => ({ ...scene, played: isPlayed(content, scene.id, lived) })), blocks }
    const traces = blocks.flatMap((block) => [...block.trace, ...(block.suggestion ? [block.suggestion, ...(block.suggestion.more ?? [])].flatMap((row) => row.trace) : [])])
    return {
        campaignId,
        canEdit: master.status === "active",
        planRevision: plan!.revision,
        session: { id: session.id, title: session.title, summary: session.summary, chapter: { id: chapter?.id ?? "", title: chapter?.title ?? "" }, lived: isLived(content, sessionId, lived), happened: hasHappened(session, lived) },
        run: doc ? runDto(doc, paid, runningIn(mates, doc.batch)) : null,
        config: { minutes: config.minutes, pace: config.pace, freedom: config.freedom, guidance: config.guidance, scopes: await scopeDtos(campaignId, config.scopes) },
        gaps: gaps.map((gap) => ({ ...gap, title: titles.get(gap.materialId) ?? "Material excluído" })),
        trimmed: doc?.trimmed ?? 0,
        scenes: script.scenes.map((scene) => ({ id: scene.id, title: scene.title, summary: scene.summary, involved: scene.involved, played: scene.played, resources: resourcesOf(scene, blocks, stock) })),
        blocks: blocks.map(blockDto),
        timing: timingIn(script, route, config.minutes, format === "one_shot"),
        route: briefOf(route, script, config.minutes),
        place: format === "one_shot" ? placeOf(content, sessionId, defaults.sessions) : null,
        entries: cited.entries,
        catalog: cited.catalog,
        images: cited.images,
        catalogImages: cited.catalogImages,
        sources: await sourcesDto(campaignId, traces.flatMap((row) => row.sources)),
    }
}

const versionDto = (doc: Pick<SessionVersionDoc, "version" | "kind" | "name" | "createdAt" | "scenes" | "blocks">): PrepVersionDto => ({ version: doc.version, kind: doc.kind, name: doc.name, createdAt: iso(doc.createdAt)!, scenes: doc.scenes.length, blocks: doc.blocks.filter((block) => !block.removed).length })
export async function readVersions(master: Master, sessionId: string): Promise<PrepVersionDto[]> {
    requireSession(contentOf(await planDocOf(master.campaignId)), sessionId)
    return (await listPrepVersions(master.campaignId, sessionId)).map(versionDto)
}
export async function readPrepVersion(master: Master, sessionId: string, version: number): Promise<PrepVersionDetailDto> {
    requireSession(contentOf(await planDocOf(master.campaignId)), sessionId)
    const doc = await loadPrepVersion(master.campaignId, sessionId, version)
    const blocks = doc.blocks.filter((block) => !block.removed)
    const { docs: _docs, ...cited } = await citedOf(master, blocks, doc.scenes.flatMap((scene) => scene.involved))
    return { ...versionDto(doc), ...cited, script: { scenes: doc.scenes.map(({ id, title, summary }) => ({ id, title, summary })), blocks: blocks.map(blockDto) } }
}

/* ------------------------------------------------------------------ estimativa */

/** Pedidos de uma sessão depois da leitura: cenas, cada cena, pistas, recapitulação, começo e fim. */
const OUTLINE = { input: 26_000, output: 3500 }
const SCENE = { input: 24_000, output: 3500 }
const REST = [{ input: 12_000, output: 1000 }, { input: 5000, output: 800 }, { input: 24_000, output: 3500 }]
const USUAL_SCENES = 5

export async function estimatePreps(master: Master, input: PrepStartInput): Promise<PrepEstimateDto> {
    const { campaignId } = master
    const [{ settings }, plan] = await Promise.all([loadCampaignStructurer(), planDocOf(campaignId)])
    const content = contentOf(plan)
    const lived = await livedEntries(campaignId, content)
    const own = settings.structurer.instructions
    const budget = await settleBudget(undefined, settings)
    const rows = await Promise.all(
        input.sessions.map(async (row) => {
            requireOpenSession(content, row.id, lived)
            const scopes = await scopesOf(campaignId, content, row)
            const { blocks } = await scopeBlocks(campaignId, scopes)
            const { reads, size } = await estimateReads(campaignId, blocks, own, "scope")
            const context = await buildContext({ _id: row.id, campaignId, config: { ...input, scopes }, waits: [], alone: [], wrote: [] }, settings).catch(uncounted)
            const condensed = context ? estimateCondensed(size, context.sources.facts, TEXTS.map((key) => context[key] ?? ""), contextRoom(budget), budget) : []
            const steps = [OUTLINE, ...Array.from({ length: Math.max(USUAL_SCENES, scenesOf(content, row.id).length) }, () => SCENE), ...REST]
            const checks = input.freedom === "faithful" ? steps.map(({ output }) => ({ input: 12_000 + output, output: 300 })) : []
            return { id: row.id, scopes: await scopeDtos(campaignId, scopes), requests: [...reads, ...condensed, ...steps, ...checks] }
        }),
    )
    const prices = await priceOf(settings, rows.map((row) => row.requests))
    return {
        sessions: rows.map(({ requests, ...row }, i) => ({ ...row, calls: requests.length, usd: prices[i] ?? null })),
        calls: rows.reduce((sum, row) => sum + row.requests.length, 0),
        usd: prices.reduce<number | null>((sum, usd) => (sum === null || usd === null ? null : sum + usd), 0),
    }
}
