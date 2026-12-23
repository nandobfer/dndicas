import type { ClientSession } from "mongoose"
import { contribute, joinContributions } from "../../analysis/contribution"
import { nameKey } from "../../journal/aliases"
import type { JournalEntryKind } from "../../journal/constants"
import { items } from "../../models/session-analysis"
import type { JournalViewer } from "../journal/visibility"
import { EMPTY_ADDITION, fieldsOf, liveEntry, saveFields, type Done } from "./entry-fields"
import type { Later } from "./later"
import { acceptsKind, madeOf } from "./proposals"

/** Uma entrada nova pode ser a que outras propostas já aprovadas desta revisão citavam pelo nome: completa a ligação delas (DND-132). */
export async function completeLinks(viewer: JournalViewer, session: ClientSession, analysisId: string, later: Later, { entryId, names, kind }: { entryId: string; names: string[]; kind: JournalEntryKind }): Promise<Done[]> {
    const known = new Set(names.map(nameKey))
    const rows = await items().find({ session: analysisId, status: "approved", applied: { $exists: true }, "waiting.0": { $exists: true } }, { session }).toArray()
    const done: Done[] = []
    for (const item of rows) {
        const found = item.waiting!.filter((link) => known.has(nameKey(link.name)) && (link.field === "relation" || acceptsKind(link.field, kind)))
        const applied = item.applied!
        const doc = found.length && applied.entryId !== entryId ? await liveEntry(viewer.campaignId, applied.entryId, session) : null
        if (!doc) continue
        const target = (field: "holder" | "location") => (found.some((link) => link.field === field) ? entryId : null)
        const { entry, contribution } = contribute(
            fieldsOf(doc),
            { ...EMPTY_ADDITION, relations: found.flatMap((link) => (link.field === "relation" ? [{ entryId, label: link.label }] : [])), details: { holder: target("holder"), location: target("location"), bond: "", steps: [] } },
            later.fields.get(applied.entryId),
        )
        done.push(await saveFields(viewer, session, doc, entry))
        await items().updateOne(
            { _id: item._id },
            {
                $set: { waiting: item.waiting!.filter((link) => !found.includes(link)), applied: { ...applied, made: joinContributions(madeOf(item), contribution), ...(applied.revision === doc.revision ? { revision: doc.revision + 1 } : {}) }, updatedAt: Date.now() },
                $inc: { revision: 1 },
            },
            { session },
        )
    }
    return done
}
