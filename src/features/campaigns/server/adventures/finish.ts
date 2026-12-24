import mongoose, { type ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { CAMPAIGN_COLORS } from "../../constants"
import { COPY_LIMITS as L } from "../../adventures/constants"
import { CampaignModel, MemberModel } from "../../models"
import { copyOrigins, copyPieces, type CopyDoc, type CopyOriginDoc, type CopyPieceDoc, type PlanFill } from "../../models/adventures"
import { castMembers } from "../../models/cast"
import { sessionPreps } from "../../models/session-prep"
import { CampaignPlans, type CampaignPlanDoc } from "../../models/plan"
import { PLAN_LIMITS } from "../../plan/constants"
import type { PlanContent, PlanNode } from "../../plan/types"
import { requireCampaignOwner } from "../access"
import { lockAtlas } from "../atlas/realtime"
import { contentOf, storePlan } from "../plan/plan"
import { snapshot } from "../plan/versions"
import { mayCopy } from "./access"
import { alive, commit, CopyError, type CopyJob } from "./job"
import { readSourceMaster } from "./read"
import { derive } from "./remap"
import { isSidecar, presentSidecars, recordOrigins, reuseChanged } from "./reuse"
import { checkRoom } from "./room"

/**
 * Última etapa (DND-146). Numa campanha nova, o documento dela e o vínculo do mestre entram por último: até lá, nada abre. Numa que já
 * existe, tudo entra numa transação só, que confere de novo o acesso, os limites e o que mudou desde a separação.
 */

type DocPiece = Extract<CopyPieceDoc, { type: "doc" }>
const originsOf = (copy: CopyDoc, pieces: readonly DocPiece[]): CopyOriginDoc[] => {
    const row = (origin: string, itemId: string, collection: string): CopyOriginDoc => ({ _id: `${copy.targetId}:${origin}`, campaignId: copy.targetId, origin, itemId, collection, copyId: copy._id })
    return pieces.flatMap((piece) => (piece.identity ? [row(piece.identity, String(piece.collection === "campaign_battlemap_versions" ? piece.doc.id : piece.doc._id), piece.collection)] : []))
}
const planOrigins = (copy: CopyDoc): CopyOriginDoc[] => (copy.plan?.origins ?? []).map(({ itemId, identity, partial }) => ({ _id: `${copy.targetId}:${identity}`, campaignId: copy.targetId, origin: identity, itemId, collection: "campaign_plans", copyId: copy._id, ...(partial ? { partial } : {}) }))

const model = (name: string) => mongoose.connection.collection(name)
async function write(pieces: readonly DocPiece[], session?: ClientSession) {
    const groups = new Map<string, DocPiece[]>()
    for (const piece of pieces) groups.set(piece.collection, [...(groups.get(piece.collection) ?? []), piece])
    for (const [name, rows] of groups)
        await model(name).bulkWrite(
            rows.map(({ doc }) => ({ replaceOne: { filter: { _id: doc._id as never }, replacement: doc, upsert: true } })),
            { session, ordered: false },
        )
}
const finished = (copy: CopyDoc): Partial<CopyDoc> => ({ state: "ready", dirty: true, attempts: 0, next: Date.now(), finishedAt: Date.now(), progress: { ...copy.progress, done: copy.progress.total } })

export async function finishStage(job: CopyJob) {
    if (!(await mayCopy(job.copy))) throw new CopyError("access")
    if (job.copy.request.target.kind === "existing") await finishExisting(job)
    else await finishNew(job)
}

async function finishNew(job: CopyJob) {
    const { copy } = job
    const { sourceId, targetId, ownerId, request, plan, cover } = copy
    if (request.target.kind === "existing" || !plan) throw new CopyError("internal")
    const { target } = request
    const cursor = copyPieces().find({ copyId: copy._id, type: "doc" }).sort({ order: 1 })
    let batch: DocPiece[] = []
    const flush = async () => {
        alive(job)
        await write(batch)
        await recordOrigins(originsOf(copy, batch))
        batch = []
    }
    for await (const piece of cursor) {
        if (piece.type === "doc") batch.push(piece)
        if (batch.length < L.batch) continue
        const { length } = batch
        await flush()
        await commit(job, { progress: { ...copy.progress, done: Math.min(copy.progress.total, copy.progress.done + length) } })
    }
    await flush()
    await recordOrigins(planOrigins(copy))
    await CampaignPlans.deleteOne({ campaignId: targetId })
    if (plan.content.nodes.length || plan.content.story || plan.houseRules) await CampaignPlans.create([{ campaignId: targetId, ...plan.content, pacing: plan.pacing ?? undefined, houseRules: plan.houseRules, revision: 1, lastVersion: 0, originalVersion: null, lastOperation: copy._id, editedAt: new Date(), updatedBy: ownerId }])
    if (!(await mayCopy(copy))) throw new CopyError("access")

    const master = await readSourceMaster(sourceId)
    await mongoose.connection.transaction(async (session) => {
        const source = await CampaignModel.findOne({ _id: sourceId, ownerId }).session(session).lean()
        if (!source || !master) throw new CopyError("access")
        // A descrição de uma campanha é lida pelo grupo dela: entre campanhas, não passa.
        const description = source.kind === "adventure" || target.kind === "adventure" ? source.description : ""
        await new CampaignModel({
            _id: targetId,
            name: target.name,
            description,
            ownerId,
            kind: target.kind,
            copiedFrom: sourceId,
            ...(cover ? { coverKey: cover.key, coverUrl: cover.url } : {}),
            ...(target.kind === "campaign" && target.party ? { expectedParty: target.party } : {}),
        }).save({ session })
        await new MemberModel({ _id: derive(copy._id, master), campaignId: targetId, userId: ownerId, role: "owner", primaryColor: CAMPAIGN_COLORS[0] }).save({ session })
        await commit(job, finished(copy), session)
    })
    Object.assign(copy, finished(copy))
}

const joinBy = <T>(mine: readonly T[], theirs: readonly T[], id: (row: T) => string): T[] => {
    const known = new Set(mine.map(id))
    return [...mine, ...theirs.filter((row) => !known.has(id(row)))]
}
/** O item veio antes só como lugar de outro: recebe o que ficou de fora, e o que o mestre já escreveu nele vem primeiro. */
function fillNode(node: PlanNode, from: PlanNode): PlanNode {
    return {
        ...node,
        involved: joinBy(node.involved, from.involved, (id) => id).slice(0, PLAN_LIMITS.involved),
        sceneId: node.sceneId ?? from.sceneId,
        requires: node.requires.length ? node.requires : from.requires,
        brief: joinBy(node.brief, from.brief, (block) => block.id),
        session: node.session && from.session ? { ...node.session, covers: joinBy(node.session.covers, from.session.covers, (cover) => cover.id).slice(0, PLAN_LIMITS.covers) } : (node.session ?? from.session),
    }
}

/** O que chega entra depois do que o plano já tem em cada lugar. */
export function mergePlans(before: PlanContent, incoming: PlanContent, fills: readonly PlanFill[] = []): PlanContent {
    const filled = new Map(fills.map(({ node }) => [node.id, node]))
    const current = { ...before, nodes: before.nodes.map((node) => (filled.has(node.id) ? fillNode(node, filled.get(node.id)!) : node)) }
    const last = new Map<string | null, number>()
    for (const node of current.nodes) last.set(node.parentId, Math.max(last.get(node.parentId) ?? 0, node.order + 1))
    const nodes = [...incoming.nodes].sort((a, b) => a.order - b.order).map((node) => {
        const order = last.get(node.parentId) ?? 0
        last.set(node.parentId, order + 1)
        return { ...node, order }
    })
    const all = [...current.nodes, ...nodes]
    const known = new Set(all.map((node) => node.id))
    return { ...current, nodes: all, arcs: [...current.arcs, ...incoming.arcs], paths: [...current.paths, ...incoming.paths.filter((path) => known.has(path.from) && known.has(path.to))], story: current.story ?? incoming.story }
}

class Changed extends Error {}
async function finishExisting(job: CopyJob) {
    const { copy } = job
    const { targetId, ownerId, plan } = copy
    if (!plan) throw new CopyError("internal")
    const pieces = (await copyPieces().find({ copyId: copy._id, type: "doc" }).sort({ order: 1 }).toArray()).filter((row): row is DocPiece => row.type === "doc")
    const origins = [...originsOf(copy, pieces), ...planOrigins(copy)]
    const sidecars = [...new Set(pieces.map((row) => row.collection).filter(isSidecar))].map((collection) => ({ collection, ids: pieces.flatMap((row) => (row.collection === collection ? [String(row.doc._id)] : [])) }))
    try {
        await mongoose.connection.transaction(async (session) => {
            alive(job)
            const campaign = await requireCampaignOwner(targetId, ownerId, session)
            // Duas cópias para a mesma campanha disputam o documento dela: a segunda enxerga o que a primeira trouxe.
            await CampaignModel.updateOne({ _id: campaign._id }, { $set: { updatedAt: new Date() } }, { session })
            const arriving = [...pieces.flatMap((row) => (row.identity ? [{ collection: row.collection, identity: row.identity }] : [])), ...plan.origins.map((row) => ({ collection: "campaign_plans" as const, identity: row.identity }))]
            if (await reuseChanged(targetId, copy.reused ?? [], arriving, session)) throw new Changed()
            // O mestre pode ter preparado, enquanto isso, um item que só tinha o lugar: o que ele fez não é trocado.
            if ((await presentSidecars(targetId, sidecars, session)).length) throw new Changed()
            if (pieces.some((row) => row.collection === "campaign_atlas_nodes" || row.collection === "campaign_atlas_marks")) await lockAtlas(targetId, session)
            const issue = await checkRoom(targetId, copy.request.target, { docs: pieces, plan: plan.content }, session)
            if (issue) throw new CopyError(issue)
            await write(pieces, session)
            await recordOrigins(origins, session)
            await settleFills(copy, session)
            await joinCast(copy, pieces, session)
            await joinPlan(copy, session)
            await commit(job, finished(copy), session)
        })
    } catch (error) {
        if (error instanceof DomainError) throw new CopyError("access")
        // Chave repetida: o destino ganhou o mesmo item ou material enquanto a cópia andava.
        if (error instanceof Changed || (error as { code?: unknown })?.code === 11000) {
            const attempts = copy.attempts + 1
            if (attempts >= L.attempts) throw new CopyError("changed")
            return commit(job, { stage: "read", attempts })
        }
        throw error
    }
    Object.assign(copy, finished(copy))
}

/** Outra cópia já completou o mesmo item? Completado por inteiro, ele não recebe mais nada. */
async function settleFills({ targetId, plan }: CopyDoc, session: ClientSession) {
    const fills = plan!.fills
    if (!fills.length) return
    const waiting = { campaignId: targetId, collection: "campaign_plans", partial: true as const }
    if ((await copyOrigins().countDocuments({ ...waiting, itemId: { $in: fills.map(({ node }) => node.id) } }, { session })) < fills.length) throw new Changed()
    await copyOrigins().updateMany({ ...waiting, itemId: { $in: fills.flatMap(({ node, whole }) => (whole ? [node.id] : [])) } }, { $unset: { partial: 1 } }, { session })
}

async function joinCast({ joined, targetId }: CopyDoc, pieces: readonly DocPiece[], session: ClientSession) {
    for (const { memberId, places } of joined ?? []) {
        const saved = await castMembers().updateOne({ _id: memberId, campaignId: targetId }, { $push: { places: { $each: places } }, $set: { listed: true, updatedAt: Date.now() }, $inc: { revision: 1 } }, { session })
        if (!saved.matchedCount) throw new Changed()
    }
    // Trechos novos num roteiro que já existia: a tela aberta do mestre precisa reler antes de salvar.
    const arriving = new Set(pieces.flatMap((row) => (row.collection === "campaign_session_preps" ? [String(row.doc._id)] : [])))
    const sessions = [...new Set(pieces.flatMap((row) => (row.collection === "campaign_session_blocks" && typeof row.doc.sessionId === "string" && !arriving.has(row.doc.sessionId) ? [row.doc.sessionId] : [])))]
    if (sessions.length) await sessionPreps().updateMany({ _id: { $in: sessions }, campaignId: targetId }, { $inc: { revision: 1 }, $set: { updatedAt: Date.now() } }, { session })
}

async function joinPlan({ _id: operation, targetId, ownerId, plan }: CopyDoc, session: ClientSession) {
    const { content, pacing, houseRules, fills } = plan!
    if (!fills.length && !content.nodes.length && !content.arcs.length && !content.paths.length) return
    const viewer = { campaignId: targetId, userId: ownerId }
    const doc = await CampaignPlans.findOne({ campaignId: targetId }).session(session).lean<CampaignPlanDoc>()
    const before = contentOf(doc)
    const after = mergePlans(before, content, fills)
    if (after.nodes.some((node) => node.brief.length > PLAN_LIMITS.blocks)) throw new CopyError("limit")
    const lastVersion = doc && before.nodes.length ? await snapshot(viewer, doc.lastVersion + 1, "auto", before, session) : (doc?.lastVersion ?? 0)
    await storePlan(viewer, doc, after, { operation, lastVersion }, session)
    // Ritmo e regras da casa são da campanha: só preenchem o que ela ainda não tem.
    if (!doc) await CampaignPlans.updateOne({ campaignId: targetId }, { $set: { houseRules, ...(pacing ? { pacing } : {}) } }, { session })
}
