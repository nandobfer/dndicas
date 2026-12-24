import { randomUUID } from "node:crypto"
import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { IMPROVISATION_LIMITS as L, type ImprovisationKind } from "../../improvisation/constants"
import { citedCatalog, citedEntries, edited } from "../../improvisation/rules"
import { improvisationContentSchema, type ImprovisationContent, type ImprovisationEdit, type ImprovisationPlace } from "../../improvisation/schema"
import { improvisations, type ImprovisationDoc } from "../../models/improvisations"
import { catalogNames } from "../journal/catalog"
import { ownerTransaction } from "../journal/entries"
import type { Master } from "../materials/access"
import { existingEntries } from "../session-prep/versions"
import { auditImprovisation, notifyImprovisations } from "./realtime"

/** Rascunhos do que o mestre improvisa (DND-144). Nenhum deles toca no diário, no roteiro ou na partida: só `incorporate.ts` faz isso. */

export const improvisationMissing = () => new DomainError(404, "Improviso não encontrado.", "NOT_FOUND")
export const improvisationConflict = () => new DomainError(409, "O improviso mudou em outra janela. Confira como ele está agora e tente de novo.", "REVISION_CONFLICT")
export const improvisationSettled = (status: ImprovisationDoc["status"]) =>
    new DomainError(409, status === "discarded" ? "Este improviso foi descartado." : "Este improviso já foi incorporado. Edite pelo diário ou pelo roteiro.", "IMPROVISATION_SETTLED")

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
        if ((await improvisations().countDocuments({ campaignId, status: "draft" }, { session })) >= L.drafts) throw new DomainError(400, `Há ${L.drafts} improvisos em rascunho. Incorpore ou descarte algum antes.`, "IMPROVISATION_LIMIT")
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
export const rewriteImprovisation = (master: Master, id: string, revision: number, content: ImprovisationContent) =>
    changeDraft(master, id, revision, "refazer", async (doc, session) => {
        const next = parsed(content)
        await checkCited(doc.campaignId, next, doc.content, session)
        return { content: next }
    })
/** Os textos, corrigidos pelo mestre na tela. */
export const editImprovisation = (master: Master, id: string, revision: number, input: ImprovisationEdit) =>
    changeDraft(master, id, revision, "editar", async (doc, session) => {
        const next = parsed(edited(doc.content, input))
        await checkCited(doc.campaignId, next, doc.content, session)
        return { content: next }
    })
export const discardImprovisation = (master: Master, id: string, revision: number) => changeDraft(master, id, revision, "descartar", async () => ({ status: "discarded" }))
