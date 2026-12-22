import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { recordAudit } from "@/lib/db"
import { JOURNAL_LIMITS } from "../../journal/constants"
import { journalEntryInputSchema } from "../../journal/schema"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { Characters, Npcs } from "../../models/preparation"
import type { WorldLinkInput } from "../../world/schema"
import { missing } from "../access"
import { claimSubject, conflict, createEntryIn, entryCreated, ownerTransaction } from "../journal/entries"
import { searchText } from "../journal/dto"
import { notifyJournal } from "../journal/realtime"
import { subjectIds, subjectKey } from "../journal/subjects"

/** Vínculo entre o registro do mundo e a ficha da mesa (DND-124). Uma ficha pertence a um só registro. */

type Subject = WorldLinkInput["subject"]
interface Author {
    campaignId: string
    userId: string
}

/** Nome da ficha ativa, ou `null` se ela não está mais na mesa. */
async function sheetName(campaignId: string, subject: Subject, session: ClientSession) {
    const filter = { _id: subject.id, campaignId, active: true }
    if (subject.kind === "character") {
        const row = await Characters.findOne(filter).select({ "sheet.name": 1 }).session(session).lean()
        return row ? String((row.sheet as { name?: string } | undefined)?.name ?? "") : null
    }
    const row = await Npcs.findOne(filter).select({ "statBlock.name": 1 }).session(session).lean()
    return row ? String((row.statBlock as { name?: string } | undefined)?.name ?? "") : null
}

/** Dá uma ficha a um registro existente, na transação de quem chama. Devolve se algo mudou. */
export async function linkRecord({ campaignId, userId }: Author, entryId: string, subject: Subject, revision: number | null, session: ClientSession) {
    const doc = await JournalEntries.findOne({ campaignId, _id: entryId, deletedAt: null }).session(session).lean<JournalEntryDoc>()
    if (!doc) throw missing()
    const current = doc.draft.subject
    if (current && subjectKey(current) === subjectKey(subject)) return false
    if (revision !== null && doc.revision !== revision) throw conflict()
    if (doc.kind !== "character" && doc.kind !== "npc") throw new DomainError(400, "Só personagens e NPCs têm ficha.", "INVALID_REFERENCE")
    if (current && (await sheetName(campaignId, current, session)) !== null) throw new DomainError(409, "Este registro já tem uma ficha na mesa.", "RECORD_LINKED")
    await claimSubject({ campaignId }, subject, entryId, session)
    const updated = await JournalEntries.updateOne({ _id: entryId, revision: doc.revision }, { $set: { "draft.subject": subject, dirty: true, updatedBy: userId }, $inc: { revision: 1 } }, { session })
    if (!updated.modifiedCount) throw conflict()
    return true
}

/**
 * A ficha mudou de nome: o registro acompanha só se tinha o mesmo nome. Um título diferente ("O Encapuzado", ligado à
 * ficha do Duque) é escolha do mestre. A publicação não muda até ele publicar.
 */
export async function renameRecords({ campaignId, userId }: Author, subject: Subject, before: string, after: string, session: ClientSession) {
    const [from, to] = [before, after].map((name) => name.trim().slice(0, JOURNAL_LIMITS.title).trim()) as [string, string]
    if (!from || !to || from === to) return []
    const docs = await JournalEntries.find({ campaignId, deletedAt: null, "draft.subject.id": subjectIds([subject.id]), "draft.subject.kind": subject.kind, "draft.title": from }).session(session).lean<JournalEntryDoc[]>()
    for (const doc of docs) {
        const search = searchText({ ...doc.draft, title: to })
        await JournalEntries.updateOne({ _id: doc._id }, { $set: { "draft.title": to, "draft.search": search, dirty: true, updatedBy: userId }, $inc: { revision: 1 } }, { session })
    }
    return docs.map((doc) => String(doc._id))
}

/** Auditoria e aviso ao mestre, depois do commit. */
export async function recordsChanged({ campaignId, ownerId, userId }: Author & { ownerId: string }, { ids, action }: { ids: string[]; action: "vincular" | "renomear" }) {
    for (const id of ids) await recordAudit({ userId, entidade: "EntradaDiarioCampanha", entidadeId: id, acao: "ATUALIZAR", depois: { campaignId, action } })
    await notifyJournal(campaignId, ownerId, { kind: "owner" })
}

/** Leva uma ficha da mesa para o mundo. A mesma operação devolve o registro já criado. */
export async function linkSheet(campaignId: string, userId: string, operation: string, { subject, entry }: WorldLinkInput) {
    const result = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        const name = await sheetName(viewer.campaignId, subject, session)
        if (name === null) throw new DomainError(404, "Esta ficha não está mais na mesa.", "NOT_FOUND")
        if (entry) return { viewer, id: entry.id, created: false, changed: await linkRecord(viewer, entry.id, subject, entry.revision, session) }
        const title = name.trim().slice(0, JOURNAL_LIMITS.title) || (subject.kind === "character" ? "Personagem" : "NPC")
        return { viewer, changed: false, ...(await createEntryIn(viewer, session, operation, journalEntryInputSchema.parse({ kind: subject.kind, title, subject }))) }
    })
    if (result.created) await entryCreated(result.viewer, result.id)
    if (result.changed) await recordsChanged(result.viewer, { ids: [result.id], action: "vincular" })
    return { id: result.id }
}
