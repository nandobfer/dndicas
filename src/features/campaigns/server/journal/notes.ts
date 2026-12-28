import mongoose from "mongoose"
import { DomainError } from "@/lib/api/route"
import { dbConnect, recordAudit } from "@/lib/db"
import { foldAccents } from "@/features/campaign-shared/journal/search"
import { userLabels } from "../dto"
import { MemberModel } from "../../models"
import { JournalNotes, type JournalNoteDoc } from "../../models/journal"
import type { JournalNoteInput } from "../../journal/schema"
import type { JournalNoteDto } from "../../journal/types"
import { missing, requireActiveCampaign } from "../access"
import { conflict } from "./entries"
import { projectTexts, visibleRefs } from "./dto"
import { withoutJournalLinks } from "./markdown"
import { notifyJournal } from "./realtime"
import { loadViewer, noteVisibilityFilter, type JournalViewer } from "./visibility"

/**
 * Notas pessoais do diário (DND-102): só o autor lê e edita; com "Compartilhar com o mestre", o mestre lê sem editar.
 * Nunca entram no DTO de outro membro. Quem sai da campanha mantém as notas guardadas, inacessíveis até voltar.
 */

const PAGE = 50

export async function noteDtos(viewer: JournalViewer, docs: JournalNoteDoc[]): Promise<JournalNoteDto[]> {
    const [{ refs, items }, members] = await Promise.all([projectTexts(viewer, docs.map((doc) => doc.body), docs.flatMap((doc) => doc.entryId ?? [])), viewer.owner ? MemberModel.find({ campaignId: viewer.campaignId, _id: { $in: [...new Set(docs.map((doc) => doc.memberId))] } }).select({ userId: 1 }).lean() : []])
    const labels = viewer.owner ? await userLabels(members.map((member) => member.userId)) : new Map()
    const authorOf = new Map(members.map((member) => [String(member._id), labels.get(member.userId)?.name ?? "Jogador"]))
    return docs.map((doc, index) => {
        const shared = doc.memberId !== viewer.memberId
        const entry = doc.entryId ? refs.entries.get(doc.entryId) : undefined
        return {
            id: String(doc._id),
            title: doc.title,
            body: items[index]!.text,
            mentions: items[index]!.mentions,
            catalogImages: items[index]!.catalogImages,
            entry: entry && doc.entryId ? { id: doc.entryId, kind: entry.kind, title: entry.title } : null,
            sharedWithMaster: doc.sharedWithMaster,
            shared,
            author: shared ? (authorOf.get(doc.memberId) ?? "Jogador") : null,
            updatedAt: new Date(doc.updatedAt).toISOString(),
            revision: doc.revision,
        }
    })
}

export async function getNote(viewer: JournalViewer, id: string) {
    if (!mongoose.isObjectIdOrHexString(id)) throw missing()
    const note = await JournalNotes.findOne({ ...noteVisibilityFilter(viewer), _id: id }).lean<JournalNoteDoc>()
    if (!note) throw missing()
    return (await noteDtos(viewer, [note]))[0]!
}

export async function listNotes(viewer: JournalViewer, cursor?: string | null) {
    const skip = Math.max(0, Number(cursor) || 0)
    const docs = await JournalNotes.find(noteVisibilityFilter(viewer)).sort({ updatedAt: -1, _id: -1 }).skip(skip).limit(PAGE + 1).lean<JournalNoteDoc[]>()
    return { items: await noteDtos(viewer, docs.slice(0, PAGE)), next: docs.length > PAGE ? String(skip + PAGE) : null }
}

async function checkEntry(viewer: JournalViewer, entryId: string | null) {
    if (!entryId) return
    const refs = await visibleRefs(viewer, [entryId], [])
    if (!refs.entries.has(entryId)) throw new DomainError(400, "A entrada vinculada não está disponível para você.", "INVALID_REFERENCE")
}

const searchOf = (input: Pick<JournalNoteInput, "title" | "body">) => foldAccents(`${input.title}\n${withoutJournalLinks(input.body)}`)

async function authorTransaction<T>(campaignId: string, userId: string, fn: (viewer: JournalViewer, session: mongoose.ClientSession) => Promise<T>) {
    await dbConnect()
    return mongoose.connection.transaction(async (session) => {
        const viewer = await loadViewer(campaignId, userId, session)
        requireActiveCampaign(viewer.status)
        return fn(viewer, session)
    })
}

async function after(viewer: JournalViewer, noteId: string, acao: "CRIAR" | "ATUALIZAR" | "EXCLUIR", shared: boolean, revokeOwner = false) {
    await recordAudit({ userId: viewer.userId, entidade: "NotaDiarioCampanha", entidadeId: noteId, acao, depois: { campaignId: viewer.campaignId, shared } })
    await notifyJournal(viewer.campaignId, shared ? viewer.ownerId : viewer.userId, { kind: "members", memberIds: [viewer.memberId], revokeOwner: revokeOwner && !viewer.owner })
}

export async function createNote(campaignId: string, userId: string, operation: string, input: JournalNoteInput) {
    const result = await authorTransaction(campaignId, userId, async (viewer, session) => {
        const existing = await JournalNotes.findOne({ campaignId: viewer.campaignId, memberId: viewer.memberId, operation }).session(session).lean<JournalNoteDoc>()
        if (existing) return { viewer, doc: existing, created: false }
        await checkEntry(viewer, input.entryId)
        const [doc] = await JournalNotes.create([{ campaignId: viewer.campaignId, memberId: viewer.memberId, userId, ...input, search: searchOf(input), revision: 1, operation }], { session })
        return { viewer, doc: doc!.toObject() as JournalNoteDoc, created: true }
    })
    if (result.created) await after(result.viewer, String(result.doc._id), "CRIAR", result.doc.sharedWithMaster)
    const [dto] = await noteDtos(result.viewer, [result.doc])
    return dto
}

/** Só o autor edita ou exclui: a nota de outro membro (mesmo compartilhada com o mestre) responde 404. */
export async function updateNote(campaignId: string, userId: string, noteId: string, revision: number, input: JournalNoteInput) {
    if (!mongoose.isObjectIdOrHexString(noteId)) throw missing()
    const result = await authorTransaction(campaignId, userId, async (viewer, session) => {
        const doc = await JournalNotes.findOne({ _id: noteId, campaignId: viewer.campaignId, memberId: viewer.memberId }).session(session).lean<JournalNoteDoc>()
        if (!doc) throw missing()
        if (doc.revision !== revision) throw conflict()
        await checkEntry(viewer, input.entryId)
        const updated = await JournalNotes.findOneAndUpdate({ _id: noteId, revision }, { $set: { ...input, search: searchOf(input) }, $inc: { revision: 1 } }, { session, returnDocument: "after" }).lean<JournalNoteDoc>()
        if (!updated) throw conflict()
        return { viewer, doc: updated, wasShared: doc.sharedWithMaster }
    })
    await after(result.viewer, noteId, "ATUALIZAR", result.wasShared || result.doc.sharedWithMaster, result.wasShared && !result.doc.sharedWithMaster)
    const [dto] = await noteDtos(result.viewer, [result.doc])
    return dto
}

export async function deleteNote(campaignId: string, userId: string, noteId: string, revision: number) {
    if (!mongoose.isObjectIdOrHexString(noteId)) throw missing()
    const result = await authorTransaction(campaignId, userId, async (viewer, session) => {
        const doc = await JournalNotes.findOneAndDelete({ _id: noteId, campaignId: viewer.campaignId, memberId: viewer.memberId, revision }, { session }).lean<JournalNoteDoc>()
        if (!doc) {
            if (await JournalNotes.exists({ _id: noteId, campaignId: viewer.campaignId, memberId: viewer.memberId }).session(session)) throw conflict()
            throw missing()
        }
        return { viewer, shared: doc.sharedWithMaster }
    })
    await after(result.viewer, noteId, "EXCLUIR", result.shared, result.shared)
    return null
}
