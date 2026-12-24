import { randomUUID } from "node:crypto"
import type { mongo } from "mongoose"
import { COPY_LIMITS as L } from "../../adventures/constants"
import { chooseItems, type CopyChoice } from "../../adventures/selection"
import type { CopyRequest } from "../../adventures/schema"
import { ATLAS_LIMITS } from "../../atlas/constants"
import { MATERIAL_LIMITS } from "../../materials/constants"
import { CampaignModel, MemberModel } from "../../models"
import { copyPieces, type CopyDoc, type CopyPieceDoc } from "../../models/adventures"
import { AtlasNodes } from "../../models/atlas"
import { materials } from "../../models/materials"
import { CampaignPlans } from "../../models/plan"
import { PLAN_LIMITS } from "../../plan/constants"
import { instance, usedBytes } from "../materials/uploads"
import { assemble, DanglingError, type Assembled } from "./assemble"
import { originalMissing } from "./baseline"
import { dropFiles } from "./files"
import { buildGraph, type Graph } from "./graph"
import { alive, commit, CopyError, type CopyJob } from "./job"
import { readSource, type Source } from "./read"
import { createRemap } from "./remap"
import { EMPTY_TARGET, findReused, identities, readTarget, reuseCast, reusedItems, type Reused, type ReusedItem } from "./reuse"

/** Primeira etapa (DND-146): lê a origem, limpa, troca os ids e separa tudo o que vai entrar. Nada aparece no destino. */

export interface Prepared {
    assembled: Assembled
    used: ReusedItem[]
    choice: CopyChoice
    reused: Reused
}
type Plan = Pick<CopyDoc, "_id" | "sourceId" | "targetId" | "request">

export async function prepareCopy(copy: Plan, source: Source, graph: Graph): Promise<Prepared> {
    const { request, targetId } = copy
    const choice = chooseItems(graph.items, request.selection)
    const known = await identities(source.campaignId)
    const existing = request.target.kind === "existing"
    const reused = new Map(existing ? await findReused(source, targetId, known) : [])
    // As linhas do elenco que ela já tem não são itens da origem com identidade: não contam como reaproveitadas na conclusão.
    const used = reusedItems(source, reused).filter((item, i, all) => all.findIndex((other) => other.id === item.id) === i)
    if (existing) {
        const target = await MemberModel.findOne({ campaignId: targetId, role: "owner" }).select({ _id: 1 }).lean()
        if (!target) throw new CopyError("access")
        for (const [id, twin] of await reuseCast(source, targetId, reused)) reused.set(id, twin)
        reused.set(source.masterId, String(target._id))
    }
    const target = existing ? await readTarget(source, targetId, reused) : EMPTY_TARGET
    const remap = createRemap({ copyId: copy._id, sourceId: source.campaignId, targetId, own: source.own, reused })
    const level = request.target.kind === "campaign" ? (request.target.party?.level ?? null) : null
    return { assembled: assemble({ source, graph, choice, remap, reused, identities: known, level, target, instance: instance(), now: Date.now() }), used, choice, reused }
}

export type LimitIssue = "space" | "limit"
/** O que entra cabe no destino? */
export async function checkRoom(targetId: string, target: CopyRequest["target"], { docs, plan }: Assembled): Promise<LimitIssue | null> {
    const count = (name: string) => docs.filter((row) => row.collection === name).length
    const bytes = docs.reduce((sum, row) => sum + (row.collection === "campaign_material_versions" ? Number(row.doc.size ?? 0) : 0), 0)
    const existing = target.kind === "existing"
    const theirs = existing ? await CampaignPlans.findOne({ campaignId: targetId }).select({ "nodes.id": 1, "paths.id": 1, "arcs.id": 1 }).lean() : null
    if ((existing ? await usedBytes(targetId) : 0) + bytes > MATERIAL_LIMITS.campaignBytes) return "space"
    const over =
        (existing && docs.length > L.existingDocs) ||
        (theirs?.nodes?.length ?? 0) + plan.nodes.length > PLAN_LIMITS.nodes ||
        (theirs?.paths?.length ?? 0) + plan.paths.length > PLAN_LIMITS.paths ||
        (theirs?.arcs?.length ?? 0) + plan.arcs.length > PLAN_LIMITS.arcs ||
        (existing ? await AtlasNodes.countDocuments({ campaignId: targetId }) : 0) + count("campaign_atlas_nodes") > ATLAS_LIMITS.places ||
        (existing ? await materials().countDocuments({ campaignId: targetId }) : 0) + count("campaign_materials") > MATERIAL_LIMITS.materials
    return over ? "limit" : null
}

export async function readStage(job: CopyJob) {
    const { copy } = job
    const source = await readSource(copy.sourceId)
    if (copy.request.version === "original" && originalMissing(source)) throw new CopyError("internal")
    const graph = buildGraph(source, copy.request.version, new Set(copy.request.current))
    alive(job)
    let prepared: Prepared
    try {
        prepared = await prepareCopy(copy, source, graph)
    } catch (error) {
        // Um id da origem sobrou: melhor não concluir do que ligar as duas campanhas.
        if (error instanceof DanglingError) throw new CopyError("internal")
        throw error
    }
    const { assembled, used } = prepared
    const issue = await checkRoom(copy.targetId, copy.request.target, assembled)
    if (issue) throw new CopyError(issue)

    const cover = await coverOf(copy)
    if (cover) assembled.files.push({ from: cover.from, to: cover.key })
    await savePieces(job, assembled)
    const heavy = assembled.docs.filter((row) => row.collection === "campaign_material_versions").length
    await commit(job, {
        stage: "files",
        progress: { done: 0, total: assembled.files.length + heavy + assembled.docs.length },
        counts: assembled.counts,
        bytes: assembled.bytes,
        lost: assembled.lost,
        reused: used,
        joined: assembled.joined,
        plan: { content: assembled.plan, pacing: assembled.pacing, houseRules: assembled.houseRules, origins: assembled.planOrigins },
        cover: cover ? { key: cover.key, url: cover.url } : null,
    })
}

/** A capa acompanha a aventura e a campanha nova que nasce dela. */
async function coverOf({ request, sourceId, targetId, cover }: CopyDoc) {
    if (request.target.kind === "existing") return null
    const row = await CampaignModel.findById(sourceId).select({ coverKey: 1 }).lean()
    if (!row?.coverKey) return null
    const version = cover?.key.split("/").at(-1) ?? randomUUID()
    return { from: row.coverKey, key: `campaigns/${targetId}/${version}`, url: `/api/campaigns/${targetId}/cover?v=${version}` }
}

/** Refazer a leitura aproveita os arquivos que já foram copiados e apaga os que não servem mais. */
async function savePieces(job: CopyJob, { docs, files }: Assembled) {
    const copyId = job.copy._id
    const before = (await copyPieces().find({ copyId, type: "file" }).toArray()).filter((row) => row.type === "file")
    const copied = new Map(before.map((row) => [row.to, row]))
    const wanted = new Set(files.map((row) => row.to))
    await dropFiles(before.filter((row) => !wanted.has(row.to)).map((row) => row.to))
    alive(job)
    await copyPieces().deleteMany({ copyId })
    const pieces: CopyPieceDoc[] = [
        ...files.map((row, order): CopyPieceDoc => ({ _id: `${copyId}:file:${row.to}`, copyId, order, type: "file", ...row, done: copied.get(row.to)?.from === row.from && copied.get(row.to)?.done === true })),
        ...docs.map((row, order): CopyPieceDoc => ({ _id: `${copyId}:${row.collection}:${String(row.doc._id)}`, copyId, order, type: "doc", ...row })),
    ]
    for (let i = 0; i < pieces.length; i += L.batch) {
        alive(job)
        await copyPieces().bulkWrite(pieces.slice(i, i + L.batch).map((piece): mongo.AnyBulkWriteOperation<CopyPieceDoc> => ({ replaceOne: { filter: { _id: piece._id }, replacement: piece, upsert: true } })))
    }
}
