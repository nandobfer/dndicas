import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { recordAudit } from "@/lib/db"
import { JOURNAL_LIMITS } from "../../journal/constants"
import { journalEntryInputSchema } from "../../journal/schema"
import { JournalEntries, type JournalEntryContent, type JournalEntryDoc } from "../../models/journal"
import { Characters, Npcs } from "../../models/preparation"
import type { WorldLinkInput } from "../../world/schema"
import { missing } from "../access"
import { claimSubject, conflict, createEntryIn, entryCreated, ownerTransaction } from "../journal/entries"
import { searchText } from "../journal/dto"
import { nextPublication, settleChanges, type EntryChange, type PublicCopy } from "../journal/publication"
import { subjectIds, subjectKey } from "../journal/subjects"
import { isPending, publicOf } from "../journal/visibility"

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

/** Dá uma ficha a um registro existente, na transação de quem chama. Devolve `null` se já era dela. */
export async function linkRecord({ campaignId, userId }: Author, entryId: string, subject: Subject, revision: number | null, session: ClientSession): Promise<EntryChange | null> {
    const doc = await JournalEntries.findOne({ campaignId, _id: entryId, deletedAt: null }).session(session).lean<JournalEntryDoc>()
    if (!doc) throw missing()
    const current = doc.draft.subject
    if (current && subjectKey(current) === subjectKey(subject)) return null
    if (revision !== null && doc.revision !== revision) throw conflict()
    if (doc.kind !== "character" && doc.kind !== "npc") throw new DomainError(400, "Só personagens e NPCs têm ficha.", "INVALID_REFERENCE")
    if (current && (await sheetName(campaignId, current, session)) !== null) throw new DomainError(409, "Este registro já tem uma ficha na mesa.", "RECORD_LINKED")
    await claimSubject({ campaignId }, subject, entryId, session)
    // Ligar "O Encapuzado" à ficha do Duque levaria o nome e o retrato dele aos jogadores: espera o mestre salvar a entrada.
    const name = await sheetName(campaignId, subject, session)
    return rewriteEntry(doc, { ...doc.draft, subject }, { userId, hold: doc.draft.title !== titleOf(name ?? "") }, session)
}

/**
 * Grava uma mudança que veio da ficha e refaz a cópia dos jogadores. `hold`, uma pendência anterior ou uma recusa da limpeza deixam
 * a cópia como está: os jogadores leem o texto anterior até o mestre salvar.
 */
export async function rewriteEntry(doc: JournalEntryDoc, draft: JournalEntryContent, { userId, hold = false }: { userId: string; hold?: boolean }, session: ClientSession): Promise<EntryChange> {
    const held: PublicCopy = { publication: doc.publication, dirty: true, audience: { kind: "owner" }, dropped: null }
    const copy =
        publicOf(doc) && (hold || isPending(doc))
            ? held
            : await nextPublication(doc.campaignId, doc, { kind: doc.kind, draft, visibility: doc.visibility }, session).catch((error: unknown) => {
                  if (error instanceof DomainError && error.status === 400) return held
                  throw error
              })
    const updated = await JournalEntries.updateOne({ _id: doc._id, revision: doc.revision }, { $set: { draft, publication: copy.publication, dirty: copy.dirty, updatedBy: userId }, $inc: { revision: 1 } }, { session })
    if (!updated.modifiedCount) throw conflict()
    return { id: String(doc._id), audience: copy.audience, dropped: copy.dropped }
}

const titleOf = (name: string) => name.trim().slice(0, JOURNAL_LIMITS.title).trim()
interface SheetFace {
    name: string
    portraitKey: string | null | undefined
}

/**
 * A ficha mudou de nome ou de retrato: o registro acompanha na hora só se tinha o mesmo nome. Um título diferente ("O Encapuzado",
 * ligado à ficha do Duque) é escolha do mestre: o que é da ficha só chega aos jogadores quando ele salvar a entrada. Quando quem
 * mexeu na ficha foi um jogador, só o texto do mestre acompanha: ninguém além dele muda o que os outros leem no diário.
 */
export async function followSheet({ campaignId, userId, owner }: Author & { owner: boolean }, subject: Subject, before: SheetFace, after: SheetFace, session: ClientSession): Promise<EntryChange[]> {
    const from = titleOf(before.name)
    const to = titleOf(after.name) || from
    if (!from || (from === to && (before.portraitKey ?? null) === (after.portraitKey ?? null))) return []
    const docs = await JournalEntries.find({ campaignId, deletedAt: null, "draft.subject.id": subjectIds([subject.id]), "draft.subject.kind": subject.kind, "draft.title": from }).session(session).lean<JournalEntryDoc[]>()
    const changes: EntryChange[] = []
    for (const doc of docs) {
        // Só o retrato mudou: a entrada que ninguém mais lê não tem o que atualizar.
        if (from === to && !publicOf(doc)) continue
        const draft = { ...doc.draft, title: to }
        changes.push(await rewriteEntry(doc, { ...draft, search: searchText(draft) }, { userId, hold: !owner }, session))
    }
    return changes
}

/** Auditoria, retratos e avisos, depois do commit. */
export async function recordsChanged({ campaignId, ownerId, userId }: Author & { ownerId: string }, { changes, action }: { changes: EntryChange[]; action: "vincular" | "acompanhar" }) {
    for (const { id } of changes) await recordAudit({ userId, entidade: "EntradaDiarioCampanha", entidadeId: id, acao: "ATUALIZAR", depois: { campaignId, action } })
    await settleChanges({ campaignId, ownerId }, changes)
}

/** Leva uma ficha da mesa para o mundo. A mesma operação devolve o registro já criado. */
export async function linkSheet(campaignId: string, userId: string, operation: string, { subject, entry }: WorldLinkInput) {
    const result = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        const name = await sheetName(viewer.campaignId, subject, session)
        if (name === null) throw new DomainError(404, "Esta ficha não está mais na mesa.", "NOT_FOUND")
        if (entry) return { viewer, id: entry.id, created: false, change: await linkRecord(viewer, entry.id, subject, entry.revision, session) }
        const title = name.trim().slice(0, JOURNAL_LIMITS.title) || (subject.kind === "character" ? "Personagem" : "NPC")
        return { viewer, change: null, ...(await createEntryIn(viewer, session, operation, journalEntryInputSchema.parse({ kind: subject.kind, title, subject }))) }
    })
    if (result.created) await entryCreated(result.viewer, result.id)
    if (result.change) await recordsChanged(result.viewer, { changes: [result.change], action: "vincular" })
    return { id: result.id }
}
