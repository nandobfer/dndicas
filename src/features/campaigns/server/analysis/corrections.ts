import type { ClientSession } from "mongoose"
import { isIntact, textIn, withdraw, type Contribution, type EntryFields } from "../../analysis/contribution"
import { historyItems } from "../../models/history"
import { items, type ItemDoc } from "../../models/session-analysis"
import { deleteEntryIn, entryDeleted } from "../journal/entries"
import type { JournalViewer } from "../journal/visibility"
import { fieldsOf, liveEntry, saveFields, type Done } from "./entry-fields"
import type { Epoch } from "./epochs"
import { approvalOf } from "./legacy"
import { textChanged, textUnknown, type OnChanged } from "./proposals"

/**
 * Retira da entrada só o que o item acrescentou (DND-132). A que nasceu dele, em que o mestre nunca mexeu e que nenhum outro item
 * sustenta é excluída, sem apagar o histórico. Qualquer mudança do mestre (texto, título, etiqueta, ficha) a mantém.
 */
export async function withdrawEntry(viewer: JournalViewer, session: ClientSession, source: Epoch["source"], item: ItemDoc, changed?: OnChanged): Promise<Done[]> {
    if (!item.applied) return []
    const { entryId, created, revision } = item.applied
    const doc = await liveEntry(viewer.campaignId, entryId, session)
    if (!doc) return []
    const untouched = created && revision === doc.revision
    const other = await items().findOne({ _id: { $ne: item._id }, campaignId: viewer.campaignId, "applied.entryId": entryId }, { session, projection: { _id: 1 } })
    // O que veio do histórico (DND-145) também sustenta a entrada.
    const imported = other ? null : await historyItems().findOne({ campaignId: viewer.campaignId, "applied.entry.id": entryId }, { session, projection: { _id: 1 } })
    if (untouched && !other && !imported) {
        const gone = await deleteEntryIn(viewer, session, entryId, doc.revision)
        return [() => entryDeleted(viewer, gone)]
    }
    const fields = fieldsOf(doc)
    const { made, unknown } = (await approvalOf(viewer.campaignId, item, session))!
    if ((unknown || !isIntact(fields.body, made)) && changed !== "keep") throw unknown ? textUnknown() : textChanged()
    const without = (from: EntryFields, was: Contribution | undefined) => (was ? { ...withdraw(from, was), ...(other || imported ? { happened: from.happened, timeline: from.timeline } : {}) } : from)
    const done = await saveFields(viewer, session, doc, without(fields, made), { source, item: item._id, made: null, edit: (from, was) => ({ entry: without(from, was && unknown ? { ...was, text: "" } : was ?? textIn(from.body, made)), contribution: null }) })
    // Quem ainda sustenta a entrada passa a responder por ela: retirado também, ela sai.
    if (untouched && other) await items().updateOne({ _id: other._id }, { $set: { "applied.created": true, "applied.revision": doc.revision + 1 } }, { session })
    if (untouched && imported) await historyItems().updateOne({ _id: imported._id }, { $set: { "applied.entry.created": true, "applied.entry.revision": doc.revision + 1 } }, { session })
    return [done]
}
