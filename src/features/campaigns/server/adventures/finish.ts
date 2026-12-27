import mongoose, { type ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { CAMPAIGN_COLORS } from "../../constants"
import { COPY_LIMITS as L } from "../../adventures/constants"
import type { PlanPacing } from "../../chapters/types"
import { expectedPartySchema } from "../../adventures/schema"
import type { CampaignFormat } from "../../format/constants"
import type { CampaignDefaults } from "../../format/schema"
import { withParty } from "../../format/view"
import { CampaignModel, MemberModel } from "../../models"
import { copyGroups, copyOrigins, copyPieces, type CopyDoc, type CopyOriginDoc, type CopyPieceDoc, type PlanFill } from "../../models/adventures"
import { castMembers } from "../../models/cast"
import { sessionPreps } from "../../models/session-prep"
import { CampaignPlans, type CampaignPlanDoc } from "../../models/plan"
import { PLAN_LIMITS } from "../../plan/constants"
import { impossibleChain, impossibleNodes } from "../../plan/reachability"
import { planTree } from "../../plan/tree"
import type { PlanContent, PlanNode } from "../../plan/types"
import { requireCampaignOwner } from "../access"
import { lockAtlas } from "../atlas/realtime"
import { contentOf, storePlan } from "../plan/plan"
import { snapshot } from "../plan/versions"
import { knownFormat, planningOf } from "../defaults"
import { countFormat } from "../telemetry"
import { mayCopy } from "./access"
import { requiredBy } from "./assemble"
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
const planOrigins = (copy: CopyDoc): CopyOriginDoc[] => (copy.plan?.origins ?? []).map(({ itemId, identity, partial, requires }) => ({ _id: `${copy.targetId}:${identity}`, campaignId: copy.targetId, origin: identity, itemId, collection: "campaign_plans", copyId: copy._id, ...(partial ? { partial, requires: requires ?? [] } : {}) }))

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

/** A duração confirmada pelo mestre vale no lugar da que veio da origem, mesmo quando é "Não sei". Uma cópia de antes da DND-167 não a traz. */
const confirmedPacing = (copied: PlanPacing | undefined, defaults: CampaignDefaults | undefined) => (copied && defaults ? { ...copied, minutes: defaults.minutes } : copied)

/** A aventura guarda o formato, o previsto e o grupo esperado da campanha, para a próxima começar igual. Uma guardada antes da DND-179 não os diz, e nada é inventado. */
type Planned = { kind?: string | null; format?: unknown; defaults?: unknown; expectedParty?: unknown }
const partyOf = (source: Planned) => expectedPartySchema.safeParse(source.expectedParty).data
const keptPlanning = (source: Planned) => {
    const expectedParty = partyOf(source)
    return { ...(knownFormat(source) ? planningOf(source) : {}), ...(expectedParty ? { expectedParty } : {}) }
}
/** A mesa nova (DND-182): o que o pedido diz vence, e o que ele não diz vem da origem. Sem formato nos dois, ele continua ausente. */
const newPlanning = ({ format, defaults }: { format?: CampaignFormat; defaults?: CampaignDefaults }, source: Planned) => ({
    format: format ?? knownFormat(source) ?? undefined,
    defaults: defaults ?? (knownFormat(source) ? withParty(planningOf(source).defaults, partyOf(source)) : undefined),
})

/** Repetir soma o mesmo: numa campanha que já existia, o que ela sabia do grupo anterior continua. */
async function recordGroup({ targetId, group }: CopyDoc, session: ClientSession) {
    if (!group?.names.length && !group?.marks.length) return
    await copyGroups().updateOne({ _id: targetId }, { $set: { campaignId: targetId }, $addToSet: { names: { $each: group.names }, marks: { $each: group.marks } } }, { upsert: true, session })
}

async function finishNew(job: CopyJob) {
    const { copy } = job
    const { sourceId, targetId, ownerId, request, plan, cover } = copy
    if (request.target.kind === "existing" || !plan) throw new CopyError("internal")
    const { target } = request
    const cursor = copyPieces().find({ copyId: copy._id, type: "doc" }).sort({ order: 1 })
    let batch: DocPiece[] = []
    /** Cada lote entra com a posse: depois de outra passada concluir, o mestre já pode ter mudado o que está aqui. */
    const flush = async (more: CopyOriginDoc[] = []) => {
        const progress = { ...copy.progress, done: Math.min(copy.progress.total, copy.progress.done + batch.length) }
        await mongoose.connection.transaction(async (session) => {
            await write(batch, session)
            await recordOrigins([...originsOf(copy, batch), ...more], session)
            await commit(job, { progress }, session)
        })
        copy.progress = progress
        batch = []
    }
    for await (const piece of cursor) {
        if (piece.type === "doc") batch.push(piece)
        if (batch.length >= L.batch) await flush()
    }
    await flush(planOrigins(copy))
    if (!(await mayCopy(copy))) throw new CopyError("access")

    const master = await readSourceMaster(sourceId)
    let created: CampaignFormat | undefined
    await mongoose.connection.transaction(async (session) => {
        await commit(job, finished(copy), session)
        const source = await CampaignModel.findOne({ _id: sourceId, ownerId }).session(session).lean()
        if (!source || !master) throw new CopyError("access")
        const planning = target.kind === "campaign" ? newPlanning(target, source) : keptPlanning(source)
        created = planning.format
        // A descrição de uma campanha é lida pelo grupo dela: entre campanhas, não passa.
        const description = source.kind === "adventure" || target.kind === "adventure" ? source.description : ""
        await new CampaignModel({
            _id: targetId,
            name: target.name,
            description,
            ownerId,
            kind: target.kind,
            copiedFrom: sourceId,
            copiedVersion: { version: request.version, revision: copy.from?.revision ?? 0, at: copy.from?.at ?? Date.now() },
            ...(cover ? { coverKey: cover.key, coverUrl: cover.url } : {}),
            ...(target.kind === "campaign" && target.party ? { expectedParty: target.party } : {}),
            ...planning,
        }).save({ session })
        await recordGroup(copy, session)
        await new MemberModel({ _id: derive(copy._id, master), campaignId: targetId, userId: ownerId, role: "owner", primaryColor: CAMPAIGN_COLORS[0] }).save({ session })
        const copied = (plan.pacing as PlanPacing | null | undefined) ?? undefined
        const pacing = confirmedPacing(copied, target.kind === "campaign" ? target.defaults : undefined)
        // `manual`: o roteiro escrito sem passar pela janela de preparar só herdou a duração, então segue a confirmada. Nos outros, ela foi escolha do mestre.
        if (target.kind === "campaign" && target.defaults) await sessionPreps().updateMany({ campaignId: targetId, "config.manual": true }, { $set: { "config.minutes": target.defaults.minutes } }, { session })
        await CampaignPlans.deleteOne({ campaignId: targetId }, { session })
        if (plan.content.nodes.length || plan.content.story || plan.houseRules) await CampaignPlans.create([{ campaignId: targetId, ...plan.content, pacing, houseRules: plan.houseRules, revision: 1, lastVersion: 0, originalVersion: null, lastOperation: copy._id, editedAt: new Date(), updatedBy: ownerId }], { session })
    })
    Object.assign(copy, finished(copy))
    if (target.kind === "campaign") countFormat(created ?? "campaign", "created")
}

const joinBy = <T>(mine: readonly T[], theirs: readonly T[], id: (row: T) => string): T[] => {
    const known = new Set(mine.map(id))
    return [...mine, ...theirs.filter((row) => !known.has(id(row)))]
}
/**
 * Os pré-requisitos que ficaram de fora na primeira cópia voltam para o grupo de onde saíram. Os que tinham vindo são do mestre: o que ele tirou
 * não volta, e o que ele pôs fica. `came`: os que o item trouxe antes.
 */
function joinRequires(mine: PlanNode["requires"], theirs: PlanNode["requires"], came: ReadonlySet<string>): PlanNode["requires"] {
    const groups = mine.map((group) => ({ ...group }))
    const rows = theirs.map(({ mode, nodeIds }) => ({ mode, had: nodeIds.filter((id) => came.has(id)), late: nodeIds.filter((id) => !came.has(id)) }))
    const pairs = new Map<number, number>()
    const pair = (fits: (group: string[], had: string[]) => boolean) =>
        rows.forEach(({ mode, had }, i) => {
            if (pairs.has(i) || !had.length) return
            const found = groups.findIndex((group, at) => group.mode === mode && ![...pairs.values()].includes(at) && fits(group.nodeIds, had))
            if (found >= 0) pairs.set(i, found)
        })
    // Primeiro os grupos que o mestre não mexeu; depois os que ele mudou e ainda têm algo do original.
    pair((group, had) => group.length === had.length && had.every((id) => group.includes(id)))
    pair((group, had) => had.some((id) => group.includes(id)))
    rows.forEach(({ mode, had, late }, i) => {
        if (!late.length) return
        const group = groups[pairs.get(i) ?? -1]
        if (group) group.nodeIds = [...new Set([...group.nodeIds, ...late])]
        // De um "qualquer um destes" que o mestre desfez, nada volta: sobraria uma exigência mais dura do que a que ele tirou.
        else if (mode === "all" || !had.length) groups.push({ mode, nodeIds: late })
    })
    return groups
}
/** O item veio antes só como lugar de outro: recebe o que ficou de fora, e o que o mestre já escreveu nele vem primeiro. */
function fillNode(node: PlanNode, from: PlanNode, came: ReadonlySet<string>): PlanNode {
    return {
        ...node,
        involved: joinBy(node.involved, from.involved, (id) => id).slice(0, PLAN_LIMITS.involved),
        sceneId: node.sceneId ?? from.sceneId,
        requires: joinRequires(node.requires, from.requires, came),
        brief: joinBy(node.brief, from.brief, (block) => block.id),
        session: node.session && from.session ? { ...node.session, covers: joinBy(node.session.covers, from.session.covers, (cover) => cover.id).slice(0, PLAN_LIMITS.covers) } : (node.session ?? from.session),
    }
}

/** Item do plano que está sendo completado → os pré-requisitos que ele já tinha trazido. */
export type Came = ReadonlyMap<string, ReadonlySet<string>>
/** O que chega entra depois do que o plano já tem em cada lugar. */
export function mergePlans(before: PlanContent, incoming: PlanContent, fills: readonly PlanFill[] = [], came: Came = new Map()): PlanContent {
    const filled = new Map(fills.map(({ node }) => [node.id, node]))
    const current = { ...before, nodes: before.nodes.map((node) => (filled.has(node.id) ? fillNode(node, filled.get(node.id)!, came.get(node.id) ?? new Set()) : node)) }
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

/** Só o que está aqui conta: o lugar e as exigências de fora valem como cumpridos, menos os que já nunca aconteciam (`blocked`). */
function alone(nodes: readonly PlanNode[], blocked: ReadonlySet<string>): PlanNode[] {
    const ids = new Set(nodes.map((node) => node.id))
    const met = (id: string) => !ids.has(id) && !blocked.has(id)
    return nodes.map((node) => ({
        ...node,
        parentId: node.parentId && met(node.parentId) ? null : node.parentId,
        requires: node.requires.flatMap(({ mode, nodeIds }) => {
            const left = nodeIds.filter((id) => !met(id))
            return left.length && (mode === "all" || left.length === nodeIds.length) ? [{ mode, nodeIds: left }] : []
        }),
    }))
}
/**
 * A regra da edição do plano (`applyPlan`): o que chega não pode tornar um item impossível. O que já era assim no destino continua, e também o
 * que já era no plano inteiro da origem e veio com o motivo. Deixar de fora a única saída de um "qualquer um destes" é um motivo novo.
 */
export function newImpossible(before: PlanContent, after: PlanContent, { content, fills, impossible: original }: Required<Pick<NonNullable<CopyDoc["plan"]>, "content" | "fills" | "impossible">>): string | null {
    const impossible = impossibleNodes(after)
    const known = impossibleNodes(before)
    const brought = impossibleNodes({ nodes: alone([...content.nodes, ...fills.map(({ node }) => node)], known) })
    const created = [...impossible].find((id) => !known.has(id) && !(original.includes(id) && brought.has(id)))
    return created ? impossibleChain(created, impossible, planTree(after)) : null
}

class Changed extends Error {}
async function finishExisting(job: CopyJob) {
    const { copy } = job
    const { targetId, ownerId, plan } = copy
    if (!plan) throw new CopyError("internal")
    // Separada por uma versão anterior do servidor: só a origem inteira diz o que falta. Os arquivos que já chegaram continuam valendo.
    if (!plan.impossible) return commit(job, { stage: "read" })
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
            await recordGroup(copy, session)
            const came = await settleFills(copy, session)
            await joinCast(copy, pieces, session)
            await joinPlan(copy, came, session)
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
async function settleFills({ targetId, plan }: CopyDoc, session: ClientSession): Promise<Came> {
    const fills = plan!.fills
    if (!fills.length) return new Map()
    const waiting = { campaignId: targetId, collection: "campaign_plans", partial: true as const }
    const rows = await copyOrigins().find({ ...waiting, itemId: { $in: fills.map(({ node }) => node.id) } }, { session }).toArray()
    if (rows.length < fills.length) throw new Changed()
    await copyOrigins().bulkWrite(
        fills.map(({ node, whole }) => ({ updateOne: { filter: { ...waiting, itemId: node.id }, update: whole ? { $unset: { partial: 1, requires: 1 } } : { $addToSet: { requires: { $each: requiredBy(node) } } } } })),
        { session },
    )
    return new Map(rows.map((row) => [row.itemId, new Set(row.requires)]))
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

async function joinPlan({ _id: operation, targetId, ownerId, plan }: CopyDoc, came: Came, session: ClientSession) {
    const { content, pacing, houseRules, fills, impossible = [] } = plan!
    if (!fills.length && !content.nodes.length && !content.arcs.length && !content.paths.length) return
    const viewer = { campaignId: targetId, userId: ownerId }
    const doc = await CampaignPlans.findOne({ campaignId: targetId }).session(session).lean<CampaignPlanDoc>()
    const before = contentOf(doc)
    const after = mergePlans(before, content, fills, came)
    const full = ({ brief, requires }: PlanNode) => brief.length > PLAN_LIMITS.blocks || requires.length > PLAN_LIMITS.groups || requires.some((group) => group.nodeIds.length > PLAN_LIMITS.requires)
    if (after.nodes.some(full)) throw new CopyError("limit")
    const cycle = newImpossible(before, after, { content, fills, impossible })
    if (cycle) throw new CopyError("cycle", cycle)
    const lastVersion = doc && before.nodes.length ? await snapshot(viewer, doc.lastVersion + 1, "auto", before, session) : (doc?.lastVersion ?? 0)
    await storePlan(viewer, doc, after, { operation, lastVersion }, session)
    // Ritmo e regras da casa são da campanha: só preenchem o que ela ainda não tem.
    if (!doc) await CampaignPlans.updateOne({ campaignId: targetId }, { $set: { houseRules, ...(pacing ? { pacing } : {}) } }, { session })
}
