import { randomUUID } from "node:crypto"
import { Types } from "mongoose"
import { COPY_FAILURES, type CopyVersion } from "../../adventures/constants"
import { firstLevel, forLevel } from "../../adventures/levels"
import type { CopyRequest } from "../../adventures/schema"
import { PICKABLE, type PickableType } from "../../adventures/selection"
import type { CopyContentDto, CopyDto, CopyPreviewDto, CopyRefDto, CopySourceDto } from "../../adventures/types"
import { MATERIAL_LIMITS } from "../../materials/constants"
import { CampaignModel } from "../../models"
import { copies, type CopyDoc } from "../../models/adventures"
import { JournalEntries } from "../../models/journal"
import { effectivePacing } from "../../format/view"
import { missing } from "../access"
import { planningOf } from "../defaults"
import { loadMaster } from "../materials/access"
import { usedBytes } from "../materials/uploads"
import { originalMissing } from "./baseline"
import { authorizeCopy } from "./commands"
import { buildGraph, type GraphItem } from "./graph"
import { prepareCopy } from "./prepare"
import { readSource } from "./read"
import { checkRoom } from "./room"

const isPickable = (item: GraphItem): item is GraphItem & { type: PickableType } => (PICKABLE as readonly string[]).includes(item.type)
const refOf = ({ id, type, title, kind }: GraphItem & { type: PickableType }): CopyRefDto => ({ id, type, title, kind: kind ?? null })
const plain = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase()

const present = (row: { _id: unknown; name: string; kind?: string | null; status: string }): CopySourceDto => ({ id: String(row._id), name: row.name, kind: row.kind === "adventure" ? "adventure" : "campaign", status: row.status === "archived" ? "archived" : "active" })

/** Só as campanhas e aventuras da própria pessoa. */
export async function listSources(userId: string): Promise<CopySourceDto[]> {
    return (await CampaignModel.find({ ownerId: userId }).select("name kind status").sort({ updatedAt: -1 }).lean()).map(present)
}

/** O que dá para levar da origem, nesta versão. */
export async function readContent(userId: string, sourceId: string, version: CopyVersion): Promise<CopyContentDto> {
    await loadMaster(sourceId, userId)
    const row = await CampaignModel.findById(sourceId).select("name kind status defaults").lean()
    if (!row) throw missing()
    const source = await readSource(sourceId)
    const without = originalMissing(source)
    const used = without ? "prepared" : version
    const graph = buildGraph(source, used)
    return {
        source: present(row),
        version: used,
        originalMissing: without,
        items: [...graph.items.values()].filter(isPickable).map((item) => ({ ...refOf(item), parentId: item.parentId ?? null, order: item.order ?? 0, levels: item.levels ?? null, bytes: item.bytes, change: item.change ?? "none", born: !!item.born, players: !!item.players })),
        level: firstLevel(graph.content.nodes),
        minutes: effectivePacing(source.plan?.pacing, planningOf(row).defaults.minutes)?.minutes ?? null,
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
    const { assembled, choice, reused, filling } = await prepareCopy({ _id: randomUUID(), sourceId, targetId, request }, source, graph)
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
    const party = target.kind === "campaign" ? target.party : null
    const chapters = graph.content.nodes.filter((node) => node.levels && choice.going.has(node.id) && !choice.shells.has(node.id))
    const moved = party ? new Map(forLevel({ ...graph.content, nodes: chapters }, party.level).nodes.map((node) => [node.id, node.levels!])) : null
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
    }
}

/** Quanto tempo uma cópia concluída ainda aparece no andamento. */
const RECENT = 24 * 3600_000

async function presentCopies(rows: readonly CopyDoc[], userId: string): Promise<CopyDto[]> {
    const names = new Map((await CampaignModel.find({ _id: { $in: rows.flatMap((row) => [row.sourceId, row.targetId]) }, ownerId: userId }).select("name").lean()).map((row) => [String(row._id), row.name]))
    return rows.map(({ _id, state, stage, progress, failure, detail, sourceId, targetId, request: { target }, counts, lost, updatedAt }) => ({
        id: _id,
        state,
        stage,
        progress,
        failure: state === "failed" && failure ? { code: failure, message: [COPY_FAILURES[failure], ...(detail && names.has(targetId) ? [detail] : [])].join(" ") } : null,
        source: { id: sourceId, name: names.get(sourceId) ?? "Origem indisponível" },
        target: { kind: target.kind, id: targetId, name: target.kind === "existing" ? (names.get(targetId) ?? "Campanha indisponível") : (names.get(targetId) ?? target.name) },
        counts,
        lost: lost ?? 0,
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
