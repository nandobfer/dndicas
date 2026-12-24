import mongoose, { type ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { CAMPAIGN_COLORS } from "../../constants"
import { COPY_LIMITS as L } from "../../adventures/constants"
import { MATERIAL_LIMITS } from "../../materials/constants"
import { CampaignModel, MemberModel } from "../../models"
import { copyPieces, type CopyDoc, type CopyOriginDoc, type CopyPieceDoc } from "../../models/adventures"
import { castMembers } from "../../models/cast"
import { sessionPreps } from "../../models/session-prep"
import { CampaignPlans, type CampaignPlanDoc } from "../../models/plan"
import { PLAN_LIMITS } from "../../plan/constants"
import type { PlanContent } from "../../plan/types"
import { requireCampaignOwner } from "../access"
import { lockAtlas } from "../atlas/realtime"
import { usedBytes } from "../materials/uploads"
import { contentOf, storePlan } from "../plan/plan"
import { snapshot } from "../plan/versions"
import { mayCopy } from "./access"
import { alive, commit, CopyError, type CopyJob } from "./job"
import { readSourceMaster } from "./read"
import { derive } from "./remap"
import { recordOrigins, reuseChanged } from "./reuse"

/**
 * Última etapa (DND-146). Numa campanha nova, o documento dela e o vínculo do mestre entram por último: até lá, nada abre. Numa que já
 * existe, tudo entra numa transação só, que confere de novo o acesso, os limites e o que mudou desde a separação.
 */

type DocPiece = Extract<CopyPieceDoc, { type: "doc" }>
const originsOf = (copy: CopyDoc, pieces: readonly DocPiece[]): CopyOriginDoc[] => {
    const row = (origin: string, itemId: string, collection: string): CopyOriginDoc => ({ _id: `${copy.targetId}:${origin}`, campaignId: copy.targetId, origin, itemId, collection, copyId: copy._id })
    return pieces.flatMap((piece) => (piece.identity ? [row(piece.identity, String(piece.collection === "campaign_battlemap_versions" ? piece.doc.id : piece.doc._id), piece.collection)] : []))
}
const planOrigins = (copy: CopyDoc): CopyOriginDoc[] => (copy.plan?.origins ?? []).map(({ itemId, identity }) => ({ _id: `${copy.targetId}:${identity}`, campaignId: copy.targetId, origin: identity, itemId, collection: "campaign_plans", copyId: copy._id }))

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

/** O que chega entra depois do que o plano já tem em cada lugar. */
export function mergePlans(current: PlanContent, incoming: PlanContent): PlanContent {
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
    const bytes = pieces.reduce((sum, row) => sum + (row.collection === "campaign_material_versions" ? Number(row.doc.size ?? 0) : 0), 0)
    try {
        await mongoose.connection.transaction(async (session) => {
            alive(job)
            const campaign = await requireCampaignOwner(targetId, ownerId, session)
            // Duas cópias para a mesma campanha disputam o documento dela: a segunda enxerga o que a primeira trouxe.
            await CampaignModel.updateOne({ _id: campaign._id }, { $set: { updatedAt: new Date() } }, { session })
            const arriving = [...pieces.flatMap((row) => (row.identity ? [{ collection: row.collection, identity: row.identity }] : [])), ...plan.origins.map((row) => ({ collection: "campaign_plans" as const, identity: row.identity }))]
            if (await reuseChanged(targetId, copy.reused ?? [], arriving, session)) throw new Changed()
            if ((await usedBytes(targetId)) + bytes > MATERIAL_LIMITS.campaignBytes) throw new CopyError("space")

            if (pieces.some((row) => row.collection === "campaign_atlas_nodes" || row.collection === "campaign_atlas_marks")) await lockAtlas(targetId, session)
            await write(pieces, session)
            await recordOrigins(origins, session)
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
    const { content, pacing, houseRules } = plan!
    if (!content.nodes.length && !content.arcs.length && !content.paths.length) return
    const viewer = { campaignId: targetId, userId: ownerId }
    const doc = await CampaignPlans.findOne({ campaignId: targetId }).session(session).lean<CampaignPlanDoc>()
    const before = contentOf(doc)
    const after = mergePlans(before, content)
    if (after.nodes.length > PLAN_LIMITS.nodes || after.paths.length > PLAN_LIMITS.paths || after.arcs.length > PLAN_LIMITS.arcs) throw new CopyError("limit")
    const lastVersion = doc && before.nodes.length ? await snapshot(viewer, doc.lastVersion + 1, "auto", before, session) : (doc?.lastVersion ?? 0)
    await storePlan(viewer, doc, after, { operation, lastVersion }, session)
    // Ritmo e regras da casa são da campanha: só preenchem o que ela ainda não tem.
    if (!doc) await CampaignPlans.updateOne({ campaignId: targetId }, { $set: { houseRules, ...(pacing ? { pacing } : {}) } }, { session })
}
