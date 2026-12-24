import { Types, type ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { recordAudit } from "@/lib/db"
import type { ScenePlan } from "../../../cast/distribution/reconcile"
import type { OccurrenceRecord } from "../../../cast/distribution/types"
import { CampaignModel } from "../../../models"
import { occurrences } from "../../../models/cast-distribution"
import { Scenes } from "../../../models/scenes"
import { TokenOps, Tokens, type Change } from "../../../models/tokens"
import { missing } from "../../access"
import { advance, sequenceOf } from "../../floors/access"
import { ownerTransaction } from "../../journal/entries"
import type { Master } from "../../materials/access"
import { notifyScenes } from "../../table-realtime"
import { history } from "../../token-history"
import { notifyTokens } from "../../token-realtime"
import { loadBoard, loadDistribution, planScene, type Distribution, type PlanOptions, type SceneBoard } from "./load"

/**
 * Grava a distribuição de uma cena (DND-157), numa transação só: relê roteiro, elenco, encontros, paredes e tokens e escreve juntos o
 * rascunho, o que se decidiu e o desfazer. Nada chega à mesa publicada, ao combate, às fichas nem ao plano do encontro.
 */

export type Actor = Pick<Master, "campaignId" | "userId">

export async function saveRecords({ campaignId, sessionId }: Pick<Distribution, "campaignId" | "sessionId">, records: readonly OccurrenceRecord[], session: ClientSession) {
    if (!records.length) return
    const updatedAt = Date.now()
    await occurrences().bulkWrite(
        records.map(({ key, ...set }) => ({ updateOne: { filter: { _id: key }, update: { $set: { ...set, campaignId, sessionId, castId: key.split(":")[0]!, updatedAt }, $inc: { revision: 1 } }, upsert: true } })),
        { session },
    )
}

/** Escreve no rascunho da cena, com um passo de desfazer para tudo. */
export async function writeTokens({ campaignId, userId }: Actor, { scene, rows }: SceneBoard, changes: readonly Change[], session: ClientSession) {
    if (!changes.length) return
    const { sceneId } = scene, scope = { campaignId, sceneId }
    const campaign = await CampaignModel.findById(campaignId).session(session)
    const doc = await Scenes.findOne({ campaignId, _id: sceneId }).session(session)
    if (!campaign || !doc) throw missing()
    advance(campaign, sceneId)
    const sequence = sequenceOf(campaign, sceneId)
    await campaign.save({ session, timestamps: false })
    doc.tokenRevision = sequence
    doc.revision++
    doc.updatedBy = userId
    await doc.save({ session })
    const live = new Map(rows.map((row) => [row.id, row.live]))
    const done = changes.map((change) => ({ ...change, after: change.after && { ...change.after, revision: sequence } }))
    await Tokens.bulkWrite(
        done.map(({ id, after }) => ({ updateOne: { filter: { ...scope, id }, update: { $set: { draft: after, base: live.get(id) ?? null }, ...(live.has(id) ? {} : { $setOnInsert: { live: null } }) }, upsert: true } })),
        { session },
    )
    const filter = { ...scope, actor: userId, draft: true }
    const { stack } = await history(filter, session)
    const stale = [...stack.filter((row) => row.state === "redo"), ...stack.filter((row) => row.state === "undo").slice(49)]
    if (stale.length) await TokenOps.updateMany({ _id: { $in: stale.map((row) => row._id) } }, { $set: { state: "done", changes: [] } }, { session })
    await new TokenOps({ ...filter, operation: crypto.randomUUID(), sequence, state: "undo", command: "distribution", changes: done }).save({ session })
}

export interface SceneResult {
    state: Distribution
    board: SceneBoard
    plan: ScenePlan
}
export const newTokenId = () => String(new Types.ObjectId())
export const sceneGone = () => new DomainError(404, "Esta cena não faz mais parte da sessão.", "NOT_FOUND")

/** `before` muda os registros já lidos, na mesma transação. Nulo: a sessão ou a cena saiu do plano. */
export async function distributeScene(actor: Actor, sessionId: string, sceneId: string, options: Omit<PlanOptions, "newId"> & { before?: (state: Distribution, session: ClientSession) => Promise<ReadonlySet<string> | void> } = {}): Promise<SceneResult | null> {
    const result = await ownerTransaction(actor.campaignId, actor.userId, async (_viewer, session) => {
        const state = await loadDistribution(actor.campaignId, sessionId, session)
        if (!state?.scenes.has(sceneId)) return null
        const renew = (await options.before?.(state, session)) ?? options.renew
        const board = await loadBoard(state, sceneId, session)
        if (!board) return null
        const plan = planScene(state, board, { ...options, renew, newId: newTokenId })
        await writeTokens(actor, board, plan.changes, session)
        await saveRecords(state, plan.records, session)
        return { state, board, plan }
    })
    if (result?.plan.changes.length) await announceScene(actor, sceneId, "distribuir", { tokens: result.plan.changes.length })
    return result
}

/** Só o mestre é avisado: o rascunho nunca chega aos jogadores. */
export async function announceScene({ campaignId, userId }: Actor, sceneId: string, action: string, details: Record<string, unknown> = {}) {
    await recordAudit({ userId, entidade: "TokenCena", entidadeId: sceneId, acao: "ATUALIZAR", depois: { campaignId, action, draft: true, ...details } }).catch(() => undefined)
    await notifyScenes(campaignId, userId)
    await notifyTokens(campaignId, userId, true)
}
