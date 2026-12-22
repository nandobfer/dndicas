import mongoose from "mongoose"
import { DomainError } from "@/lib/api/route"
import { dbConnect, recordAudit } from "@/lib/db"
import { foldAccents } from "@/features/campaign-shared/journal/search"
import { userLabels } from "../dto"
import { MemberModel } from "../../models"
import { JournalNotes, type JournalNoteDoc } from "../../models/journal"
import { withoutJournalLinks } from "../../journal/links"
import type { JournalNoteInput } from "../../journal/schema"
import type { JournalNoteDto } from "../../journal/types"
import { missing, requireActiveCampaign } from "../access"
import { conflict } from "./entries"
import { rewriteLinks, visibleRefs, linkTargets } from "./dto"
import { notifyJournal } from "./realtime"
import { loadViewer, noteVisibilityFilter, type JournalViewer } from "./visibility"

/**
 * Notas pessoais do diário (DND-102): só o autor lê e edita; com "Compartilhar com o mestre", o mestre lê sem editar.
 * Nunca entram no DTO de outro membro. Quem sai da campanha mantém as notas guardadas, inacessíveis até voltar.
 */

const PAGE = 50

export async function noteDtos(viewer: JournalViewer, docs: JournalNoteDoc[]): Promise<JournalNoteDto[]> {
    const entryIds = docs.flatMap((doc) => [...(doc.entryId ? [doc.entryId] : []), ...linkTargets(doc.body).entries])
    const noteIds = docs.flatMap((doc) => linkTargets(doc.body).notes)
    const [refs, members] = await Promise.all([visibleRefs(viewer, entryIds, noteIds), viewer.owner ? MemberModel.find({ campaignId: viewer.campaignId, _id: { $in: [...new Set(docs.map((doc) => doc.memberId))] } }).select({ userId: 1 }).lean() : []])
    const labels = viewer.owner ? await userLabels(members.map((member) => member.userId)) : new Map()
    const authorOf = new Map(members.map((member) => [String(member._id), labels.get(member.userId)?.name ?? "Jogador"]))
    return docs.map((doc) => {
        const shared = doc.memberId !== viewer.memberId
        const entry = doc.entryId ? refs.entries.get(doc.entryId) : undefined
        return {
            id: String(doc._id),
            title: doc.title,
            body: rewriteLinks(doc.body, refs),
            entry: entry && doc.entryId ? { id: doc.entryId, kind: entry.kind, title: entry.title } : null,
            sharedWithMaster: doc.sharedWithMaster,
            shared,
            author: shared ? (authorOf.get(doc.memberId) ?? "Jogador") : null,
            updatedAt: new Date(doc.updatedAt).toISOString(),
            revision: doc.revision,
        }
    })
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

async function after(viewer: JournalViewer, noteId: string, acao: "CRIAR" | "ATUALIZAR" | "EXCLUIR", shared: boolean) {
    await recordAudit({ userId: viewer.userId, entidade: "NotaDiarioCampanha", entidadeId: noteId, acao, depois: { campaignId: viewer.campaignId, shared } })
    await notifyJournal(viewer.campaignId, shared ? viewer.ownerId : viewer.userId, { kind: "members", memberIds: [viewer.memberId] })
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
    await after(result.viewer, noteId, "ATUALIZAR", result.wasShared || result.doc.sharedWithMaster)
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
    await after(result.viewer, noteId, "EXCLUIR", result.shared)
    return null
}
