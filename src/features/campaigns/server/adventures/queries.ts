import { randomUUID } from "node:crypto"
import { Types } from "mongoose"
import { z } from "zod"
import { COPY_FAILURES, COPY_LIMITS, COPY_VERSIONS, type CopyVersion } from "../../adventures/constants"
import { firstLevel, forLevel, targetLevel } from "../../adventures/levels"
import { expectedPartySchema, type CopyRequest } from "../../adventures/schema"
import { PICKABLE, type PickableType } from "../../adventures/selection"
import type { CopyContentDto, CopyDto, CopyFilesDto, CopyPreviewDto, CopyTextDto, CopyRefDto, CopySourceDto, PendingTextsDto } from "../../adventures/types"
import { MATERIAL_LIMITS } from "../../materials/constants"
import { CampaignModel } from "../../models"
import { copies, type CopyDoc } from "../../models/adventures"
import { JournalEntries } from "../../models/journal"
import { inheritedDefaults } from "../../format/view"
import { missing } from "../access"
import { knownFormat, planningOf } from "../defaults"
import { loadMaster } from "../materials/access"
import { usedBytes } from "../materials/uploads"
import { originalMissing } from "./baseline"
import { authorizeCopy } from "./commands"
import { buildGraph, type GraphItem } from "./graph"
import { filesDto, findMissing, presentMissing } from "./missing"
import { coverOf, prepareCopy } from "./prepare"
import { readSource } from "./read"
import { compareVersions } from "./review"
import { checkRoom } from "./room"

const isPickable = (item: GraphItem): item is GraphItem & { type: PickableType } => (PICKABLE as readonly string[]).includes(item.type)
const refOf = ({ id, type, title, kind }: GraphItem & { type: PickableType }): CopyRefDto => ({ id, type, title, kind: kind ?? null })
const plain = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase()

const present = (row: { _id: unknown; name: string; kind?: string | null; status: string; format?: unknown }): CopySourceDto => ({ id: String(row._id), name: row.name, kind: row.kind === "adventure" ? "adventure" : "campaign", status: row.status === "archived" ? "archived" : "active", format: knownFormat(row) })

/** Só as campanhas e aventuras da própria pessoa. */
export async function listSources(userId: string): Promise<CopySourceDto[]> {
    return (await CampaignModel.find({ ownerId: userId }).select("name kind status format").sort({ updatedAt: -1 }).lean()).map(present)
}

/** O que dá para levar da origem, nesta versão. */
export async function readContent(userId: string, sourceId: string, version: CopyVersion): Promise<CopyContentDto> {
    await loadMaster(sourceId, userId)
    const row = await CampaignModel.findById(sourceId).select("name kind status format defaults expectedParty copiedFrom copiedVersion").lean()
    if (!row) throw missing()
    const source = await readSource(sourceId)
    const without = originalMissing(source)
    const used = without ? "prepared" : version
    const graph = buildGraph(source, used)
    const planning = planningOf(row)
    const expected = expectedPartySchema.safeParse(row.expectedParty).data ?? null
    const from = row.kind === "adventure" && row.copiedFrom ? await CampaignModel.findOne({ _id: row.copiedFrom, ownerId: userId }).select("name").lean() : null
    return {
        source: present(row),
        version: used,
        originalMissing: without,
        items: [...graph.items.values()].filter(isPickable).map((item) => ({ ...refOf(item), parentId: item.parentId ?? null, order: item.order ?? 0, levels: item.levels ?? null, bytes: item.bytes, change: item.change ?? "none", born: !!item.born, players: !!item.players })),
        level: firstLevel(graph.content.nodes),
        minutes: inheritedDefaults(knownFormat(row), planning.defaults, expected, source.plan?.pacing).minutes,
        format: knownFormat(row),
        defaults: planning.defaults,
        expected,
        compare: compareVersions(source, (which) => (which === used ? graph : buildGraph(source, which))),
        origin: from && { id: String(from._id), name: from.name, version: z.enum(COPY_VERSIONS).safeParse((row.copiedVersion as { version?: unknown } | null | undefined)?.version).data ?? null },
    }
}

/** O que aconteceria com este pedido, sem gravar nada. */
export async function previewCopy(userId: string, request: CopyRequest): Promise<CopyPreviewDto> {
    await authorizeCopy(request, userId)
    const { target, sourceId } = request
    const targetId = target.kind === "existing" ? target.campaignId : new Types.ObjectId().toHexString()
    const source = await readSource(sourceId)
    const missed = request.version === "original" ? originalMissing(source) : null
    const graph = buildGraph(source, missed ? "prepared" : request.version, new Set(request.current))
    const { assembled, choice, reused, filling, texts } = await prepareCopy({ _id: randomUUID(), sourceId, targetId, request }, source, graph)
    const issue = await checkRoom(targetId, target, assembled)
    const refs = (ids: Iterable<string>) => [...ids].flatMap((id) => {
        const item = graph.items.get(id)
        return item && isPickable(item) ? [refOf(item)] : []
    })
    const entering = [...choice.going].flatMap((id) => {
        const item = graph.items.get(id)
        return item?.type === "entry" && !reused.has(id) && !assembled.dropped.has(id) ? [item] : []
    })
    const theirs = target.kind === "existing" ? await JournalEntries.find({ campaignId: targetId, deletedAt: null }).select("draft.title").lean<{ draft: { title: string } }[]>() : []
    const names = new Set(theirs.map((row) => plain(row.draft.title)))
    const current = new Set(request.current)
    const level = targetLevel(target)
    const chapters = graph.content.nodes.filter((node) => node.levels && choice.going.has(node.id) && !choice.shells.has(node.id))
    const moved = level ? new Map(forLevel({ ...graph.content, nodes: chapters }, level).nodes.map((node) => [node.id, node.levels!])) : null
    return {
        counts: assembled.counts,
        bytes: assembled.bytes,
        free: Math.max(0, MATERIAL_LIMITS.campaignBytes - (target.kind === "existing" ? await usedBytes(targetId) : 0)),
        needed: refs(choice.needed.filter((id) => !reused.has(id) && !assembled.dropped.has(id))),
        dropped: refs(assembled.dropped),
        unplaced: refs(assembled.unplaced),
        recommended: refs(choice.recommended.filter((id) => !reused.has(id))),
        asText: refs(choice.asText.filter((id) => !reused.has(id))),
        reused: refs([...choice.going].filter((id) => reused.has(id) && !choice.shells.has(id) && !filling.has(id))),
        filled: refs(filling),
        sameNames: refs(entering.filter((item) => names.has(plain(item.title))).map((item) => item.id)),
        changed: entering.flatMap((item) => (item.change && item.change !== "none" ? [{ ...refOf({ ...item, type: "entry" }), lost: item.change === "lost", usesCurrent: item.change === "lost" || current.has(item.id) }] : [])),
        players: refs(entering.filter((item) => item.players).map((item) => item.id)),
        lost: assembled.lost,
        levels: chapters.map((node) => ({ id: node.id, title: node.title, from: node.levels!, to: moved?.get(node.id) ?? node.levels! })),
        issue: missed ?? (issue && COPY_FAILURES[issue]),
        ...textPage(texts),
    }
}
const textPage = (texts: CopyTextDto[]): PendingTextsDto => ({ texts: texts.slice(0, COPY_LIMITS.texts), moreTexts: Math.max(0, texts.length - COPY_LIMITS.texts) })

/** Os textos que pararam uma cópia (DND-179), lidos da origem como ela está agora: nenhum trecho fica guardado no andamento. */
export async function readPending(userId: string, copyId: string): Promise<PendingTextsDto> {
    const copy = await copies().findOne({ _id: copyId, ownerId: userId, state: "failed", failure: "review" })
    if (!copy) throw missing()
    await authorizeCopy(copy.request, userId)
    const source = await readSource(copy.sourceId)
    const graph = buildGraph(source, copy.request.version === "original" && originalMissing(source) ? "prepared" : copy.request.version, new Set(copy.request.current))
    return textPage((await prepareCopy(copy, source, graph)).pending)
}

/** Os arquivos deste pedido que não existem mais (DND-179). À parte da prévia, que não espera o armazenamento. */
export async function checkFiles(userId: string, request: CopyRequest): Promise<CopyFilesDto> {
    await authorizeCopy(request, userId)
    const { target, sourceId } = request
    const targetId = target.kind === "existing" ? target.campaignId : new Types.ObjectId().toHexString()
    const source = await readSource(sourceId)
    const graph = buildGraph(source, request.version === "original" && originalMissing(source) ? "prepared" : request.version, new Set(request.current))
    const { assembled } = await prepareCopy({ _id: randomUUID(), sourceId, targetId, request }, source, graph)
    const cover = await coverOf({ request, sourceId, targetId })
    return filesDto(await findMissing([...assembled.files.map(({ from, kind, title }) => ({ key: from, kind, title })), ...(cover ? [{ key: cover.from, kind: "cover" as const, title: "" }] : [])]))
}

/** Quanto tempo uma cópia concluída ainda aparece no andamento. */
const RECENT = 24 * 3600_000

async function presentCopies(rows: readonly CopyDoc[], userId: string): Promise<CopyDto[]> {
    const found = await CampaignModel.find({ _id: { $in: rows.flatMap((row) => [row.sourceId, row.targetId]) }, ownerId: userId }).select("name kind format").lean()
    const names = new Map(found.map((row) => [String(row._id), row.name]))
    const formats = new Map(found.map((row) => [String(row._id), knownFormat(row)]))
    /** O da mesa que já existe; até lá, o pedido ou, sem ele, o da origem. */
    const formatOf = (target: CopyDoc["request"]["target"], sourceId: string, targetId: string) => (target.kind === "campaign" ? (formats.get(targetId) ?? target.format ?? formats.get(sourceId) ?? null) : null)
    /** Quem não é mais dono da origem não lê os nomes do que há nela. */
    const named = (sourceId: string, files: CopyDoc["missing"] = []) => (names.has(sourceId) ? files : files.map((file) => ({ ...file, title: "" })))
    return rows.map(({ _id, state, stage, progress, failure, detail, sourceId, targetId, request: { target, replay }, counts, lost, missing: absentNow, absent, unplaced, updatedAt }) => ({
        id: _id,
        state,
        stage,
        progress,
        failure: state === "failed" && failure ? { code: failure, message: [COPY_FAILURES[failure], ...(detail && names.has(targetId) ? [detail] : [])].join(" ") } : null,
        source: { id: sourceId, name: names.get(sourceId) ?? "Origem indisponível" },
        target: { kind: target.kind, id: targetId, name: target.kind === "existing" ? (names.get(targetId) ?? "Campanha indisponível") : (names.get(targetId) ?? target.name), format: formatOf(target, sourceId, targetId) },
        counts,
        lost: lost ?? 0,
        missing: state === "failed" && failure === "missing" ? presentMissing(named(sourceId, absentNow)) : [],
        without: presentMissing(named(sourceId, absent)),
        unplaced: unplaced ?? 0,
        replay: !!replay,
        updatedAt: new Date(updatedAt).toISOString(),
    }))
}
export async function listCopies(userId: string) {
    return presentCopies(await copies().find({ ownerId: userId, $or: [{ state: { $in: ["running", "failed"] } }, { state: "ready", updatedAt: { $gte: Date.now() - RECENT } }] }).sort({ updatedAt: -1 }).limit(20).toArray(), userId)
}
export async function readCopy(userId: string, copyId: string) {
    const [copy] = await presentCopies(await copies().find({ _id: copyId, ownerId: userId }).toArray(), userId)
    if (!copy) throw missing()
    return copy
}
