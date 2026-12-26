import { randomUUID } from "node:crypto"
import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { IMPROVISATION_LIMITS as L, type ImprovisationKind } from "../../improvisation/constants"
import { citedCatalog, citedEntries, edited } from "../../improvisation/rules"
import { improvisationContentSchema, type ImprovisationContent, type ImprovisationEdit, type ImprovisationPlace } from "../../improvisation/schema"
import { freshness, minutesLeft, reservesOf, reviewed, type TimeBasis } from "../../improvisation/time"
import { improvisations, type ImprovisationDoc } from "../../models/improvisations"
import { planDocOf } from "../chapters/round"
import { catalogNames } from "../journal/catalog"
import { ownerTransaction } from "../journal/entries"
import type { Master } from "../materials/access"
import { contentOf } from "../plan/plan"
import { existingEntries } from "../session-prep/versions"
import { countTimeProposal } from "../telemetry"
import { auditImprovisation, notifyImprovisations } from "./realtime"
import { loadSituation, type Situation } from "./situation"

/** Rascunhos do que o mestre improvisa (DND-144). Nenhum deles toca no diário, no roteiro ou na partida: só `incorporate.ts` faz isso. */

export const improvisationMissing = () => new DomainError(404, "Improviso não encontrado.", "NOT_FOUND")
export const improvisationConflict = () => new DomainError(409, "O improviso mudou em outra janela. Confira como ele está agora e tente de novo.", "REVISION_CONFLICT")
export const improvisationSettled = (status: ImprovisationDoc["status"]) =>
    new DomainError(409, status === "discarded" ? "Este improviso foi descartado." : "Este improviso já foi incorporado. Edite pelo diário ou pelo roteiro.", "IMPROVISATION_SETTLED")

const draftLimit = () => new DomainError(400, `Há ${L.drafts} improvisos em rascunho. Incorpore ou descarte algum antes.`, "IMPROVISATION_LIMIT")
export const improvisationEnded = () => new DomainError(409, "A partida em que este improviso nasceu foi encerrada. Ele fica só para consulta.", "IMPROVISATION_ENDED")

export async function loadImprovisation(campaignId: string, id: string, session?: ClientSession): Promise<ImprovisationDoc> {
    const doc = await improvisations().findOne({ _id: id, campaignId }, { session })
    if (!doc) throw improvisationMissing()
    return doc
}

/** Só o que entrou agora precisa existir: algo excluído depois não impede corrigir um texto. */
async function checkCited(campaignId: string, content: ImprovisationContent, before: ImprovisationContent | null, session: ClientSession) {
    const known = new Set(before ? citedEntries(before) : [])
    const entries = citedEntries(content).filter((id) => !known.has(id))
    if ((await existingEntries(campaignId, entries, session)).size !== entries.length) throw new DomainError(400, "Um registro citado não existe nesta campanha.", "INVALID_REFERENCE")
    const keyOf = ({ kind, id }: { kind: string; id: string }) => `${kind}:${id}`
    const had = new Set((before ? citedCatalog(before) : []).map(keyOf))
    const catalog = citedCatalog(content).filter((ref) => !had.has(keyOf(ref)))
    if (catalog.length && (await catalogNames(catalog, session)).size !== new Set(catalog.map(keyOf)).size) throw new DomainError(400, "Algo citado não está no catálogo.", "INVALID_REFERENCE")
}
function parsed(content: ImprovisationContent): ImprovisationContent {
    const result = improvisationContentSchema.safeParse(content)
    if (!result.success) throw new DomainError(400, result.error.issues[0]?.message ?? "Confira o improviso.", "INVALID_IMPROVISATION")
    return result.data
}

export async function createImprovisation(master: Master, input: { kind: ImprovisationKind; place: ImprovisationPlace | null; playId: string | null; content: ImprovisationContent }): Promise<ImprovisationDoc> {
    const content = parsed(input.content)
    const { viewer, doc } = await ownerTransaction(master.campaignId, master.userId, async (viewer, session) => {
        const { campaignId, userId } = viewer
        if ((await improvisations().countDocuments({ campaignId, status: "draft" }, { session })) >= L.drafts) throw draftLimit()
        await checkCited(campaignId, content, null, session)
        const now = Date.now()
        const doc: ImprovisationDoc = { _id: randomUUID(), campaignId, kind: input.kind, status: "draft", place: input.place, playId: input.playId, content, result: null, revision: 1, createdBy: userId, createdAt: now, updatedAt: now }
        await improvisations().insertOne(doc, { session })
        return { viewer, doc }
    })
    await auditImprovisation(master.userId, doc._id, { action: "criar", kind: doc.kind, records: content.records.length, blocks: content.blocks.length })
    await notifyImprovisations(viewer.campaignId, viewer.ownerId)
    return doc
}

/** O estado da partida que o rascunho guarda, para saber depois se envelheceu. */
export const basisNow = ({ sceneId, reading, played, notes, party, fight }: Situation) => ({ sceneId, played, reserves: reservesOf(reading).map(({ sceneId, minutes }) => ({ sceneId, minutes })), notes, party, fight, checkedAt: Date.now() })
/** A partida deste rascunho, dentro ou fora de uma transação. */
export const situationOf = async (doc: Pick<ImprovisationDoc, "campaignId" | "place">, session?: ClientSession) => loadSituation(doc.campaignId, doc.place?.sessionId ?? null, contentOf(await planDocOf(doc.campaignId, session)), session)

type TimeOption = { content: ImprovisationContent; time: TimeBasis }
/**
 * As opções de um pedido de tempo (DND-176), todas ou nenhuma. O mesmo pedido, repetido ou ao mesmo tempo, devolve as que já existem
 * (`created: false`). `build` monta as opções com a partida lida dentro da transação. `replaces`: o pedido que este refaz.
 */
export async function createTimeOptions(master: Master, { requestId, replaces, place, build }: { requestId: string; replaces: string | null; place: ImprovisationPlace | null; build: (situation: Situation) => TimeOption[] }): Promise<{ docs: ImprovisationDoc[]; created: boolean }> {
    const { campaignId } = master
    const stored = (session?: ClientSession) => improvisations().find({ campaignId, "time.requestId": requestId }, { session }).sort({ "time.option": 1 }).toArray()
    const { docs, created, ownerId } = await ownerTransaction(campaignId, master.userId, async ({ ownerId, userId }, session) => {
        const known = await stored(session)
        if (known.length) return { docs: known, created: false, ownerId }
        const situation = await situationOf({ campaignId, place }, session)
        const options = build(situation).map((row) => ({ ...row, content: parsed(row.content) }))
        if (replaces) await improvisations().updateMany({ campaignId, "time.requestId": replaces, status: "draft" }, { $set: { status: "discarded", updatedAt: Date.now() }, $inc: { revision: 1 } }, { session })
        if ((await improvisations().countDocuments({ campaignId, status: "draft" }, { session })) + options.length > L.drafts) throw draftLimit()
        for (const { content } of options) await checkCited(campaignId, content, null, session)
        const now = Date.now()
        const docs = options.map(({ content, time }): ImprovisationDoc => ({ _id: randomUUID(), campaignId, kind: "time", status: "draft", place, playId: situation.playId, content, time, result: null, revision: 1, createdBy: userId, createdAt: now, updatedAt: now }))
        await improvisations().insertMany(docs, { session })
        return { docs, created: true, ownerId }
    }).catch(async (error: { code?: number }) => {
        // O índice único barrou o segundo de dois envios ao mesmo tempo: vale o que o primeiro guardou.
        const docs = error.code === 11000 ? await stored() : []
        if (!docs.length) throw error
        return { docs, created: false, ownerId: master.userId }
    })
    if (created) {
        await auditImprovisation(master.userId, docs[0]!._id, { action: "criar", kind: "time", time: docs[0]!.time!.action, options: docs.length })
        await notifyImprovisations(campaignId, ownerId)
    }
    return { docs, created }
}

/** Muda um rascunho; `fn` recebe o que está guardado. */
async function changeDraft(master: Master, id: string, revision: number, action: string, fn: (doc: ImprovisationDoc, session: ClientSession) => Promise<Partial<ImprovisationDoc>>): Promise<ImprovisationDoc> {
    const { viewer, doc } = await ownerTransaction(master.campaignId, master.userId, async (viewer, session) => {
        const doc = await loadImprovisation(viewer.campaignId, id, session)
        if (doc.status !== "draft") throw improvisationSettled(doc.status)
        if (doc.revision !== revision) throw improvisationConflict()
        const next = { ...(await fn(doc, session)), revision: revision + 1, updatedAt: Date.now() }
        const saved = await improvisations().updateOne({ _id: id, campaignId: viewer.campaignId, revision }, { $set: next }, { session })
        if (!saved.matchedCount) throw improvisationConflict()
        return { viewer, doc: { ...doc, ...next } }
    })
    await auditImprovisation(master.userId, id, { action, kind: doc.kind })
    await notifyImprovisations(viewer.campaignId, viewer.ownerId)
    return doc
}

/** O conteúdo inteiro, refeito pelo Agente Opex a pedido do mestre. */
export const rewriteImprovisation = (master: Master, id: string, revision: number, content: ImprovisationContent, basis?: Pick<ImprovisationDoc, "time" | "playId">) =>
    changeDraft(master, id, revision, "refazer", async (doc, session) => {
        const next = parsed(content)
        await checkCited(doc.campaignId, next, doc.content, session)
        return { content: next, ...basis }
    })
/** Os textos, corrigidos pelo mestre na tela. */
export const editImprovisation = (master: Master, id: string, revision: number, input: ImprovisationEdit) =>
    changeDraft(master, id, revision, "editar", async (doc, session) => {
        const next = parsed(edited(doc.content, input))
        await checkCited(doc.campaignId, next, doc.content, session)
        return { content: next }
    })
export async function discardImprovisation(master: Master, id: string, revision: number) {
    const doc = await changeDraft(master, id, revision, "descartar", async () => ({ status: "discarded" }))
    if (doc.time) countTimeProposal("discarded")
    return doc
}
/** "Conferi, ainda vale" (DND-176): o plano continua, conferido com a partida de agora e sem a IA. Uma partida encerrada não volta. */
export const revalidateImprovisation = (master: Master, id: string, revision: number) =>
    changeDraft(master, id, revision, "conferir", async (doc, session) => {
        const { time, content } = doc
        if (!time || !content.time) throw new DomainError(400, "Só um ajuste de tempo pode ser conferido.")
        const now = await situationOf(doc, session)
        const sceneId = doc.place?.sceneId ?? null
        if (!freshness({ basis: time, playId: doc.playId, sceneId, plan: content.time }, now).canRevalidate) throw improvisationEnded()
        const left = minutesLeft(time, now, sceneId)
        return { playId: now.playId, content: parsed({ ...content, time: reviewed(content.time, now, time, randomUUID) }), time: { ...time, ...basisNow(now), asked: time.asked === null ? null : left, limit: left } }
    })
