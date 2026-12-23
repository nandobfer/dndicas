import type { ClientSession } from "mongoose"
import { isIntact, withdraw, type EntryFields } from "../../analysis/contribution"
import { items, type ItemDoc } from "../../models/session-analysis"
import { deleteEntryIn, entryDeleted } from "../journal/entries"
import type { JournalViewer } from "../journal/visibility"
import { fieldsOf, liveEntry, saveFields, type Done } from "./entry-fields"
import type { Epoch } from "./epochs"
import { madeOf, textChanged, type OnChanged } from "./proposals"

const isBare = ({ body, relations, attachments, sources, aliases, details, status }: EntryFields) => !body.trim() && !status && !details && ![relations, attachments, sources, aliases].some((list) => list.length)

/**
 * Retira da entrada só o que o item acrescentou (DND-132). A que nasceu dele e ninguém mudou depois é excluída, sem apagar o histórico.
 * O que outro item aprovado também sustenta fica.
 */
export async function withdrawEntry(viewer: JournalViewer, session: ClientSession, source: Epoch["source"], item: ItemDoc, changed?: OnChanged): Promise<Done[]> {
    if (!item.applied) return []
    const { entryId, created, revision } = item.applied
    const doc = await liveEntry(viewer.campaignId, entryId, session)
    if (!doc) return []
    if (created && revision === doc.revision) {
        const gone = await deleteEntryIn(viewer, session, entryId, doc.revision)
        return [() => entryDeleted(viewer, gone)]
    }
    const made = madeOf(item)
    const fields = fieldsOf(doc)
    if (!isIntact(fields.body, made) && changed !== "keep") throw textChanged()
    const shared = await items().findOne({ _id: { $ne: item._id }, campaignId: viewer.campaignId, status: "approved", "applied.entryId": entryId }, { session, projection: { _id: 1 } })
    const without = (from: EntryFields, was: typeof made) => ({ ...withdraw(from, was), ...(shared ? { happened: from.happened, timeline: from.timeline } : {}) })
    const next = withdraw(fields, made)
    // Quem ainda sustenta a entrada passa a responder por ela: retirado também, ela sai.
    if (shared && created) await items().updateOne({ _id: shared._id }, { $set: { "applied.created": true } }, { session })
    if (created && !shared && isBare(next)) {
        const gone = await deleteEntryIn(viewer, session, entryId, doc.revision)
        return [() => entryDeleted(viewer, gone)]
    }
    return [await saveFields(viewer, session, doc, without(fields, made), { source, item: item._id, made: null, edit: (from, was) => ({ entry: was ? without(from, was) : from, contribution: null }) })]
}
