import type { ClientSession } from "mongoose"
import { contribute, joinContributions, type Addition } from "../../analysis/contribution"
import { nameKey } from "../../journal/aliases"
import type { JournalEntryKind } from "../../journal/constants"
import { relationOf } from "../../journal/relations"
import { items } from "../../models/session-analysis"
import type { JournalViewer } from "../journal/visibility"
import { EMPTY_ADDITION, fieldsOf, liveEntry, saveFields, type Done } from "./entry-fields"
import type { Epoch } from "./epochs"
import type { Later } from "./later"
import { acceptsKind } from "./proposals"

/** Uma entrada nova pode ser a que outras propostas já aprovadas desta revisão citavam pelo nome: completa a ligação delas (DND-132). */
export async function completeLinks(viewer: JournalViewer, session: ClientSession, source: Epoch["source"], later: Later, { entryId, names, kind }: { entryId: string; names: string[]; kind: JournalEntryKind }): Promise<Done[]> {
    const known = new Set(names.map(nameKey))
    const rows = await items().find({ session: source.id, status: "approved", applied: { $exists: true }, "waiting.0": { $exists: true } }, { session }).toArray()
    const done: Done[] = []
    for (const item of rows) {
        const found = item.waiting!.filter((link) => known.has(nameKey(link.name)) && (link.field === "relation" || acceptsKind(link.field, kind)))
        const applied = item.applied!
        const doc = found.length && applied.entryId !== entryId ? await liveEntry(viewer.campaignId, applied.entryId, session) : null
        if (!doc) continue
        const target = (field: "holder" | "location") => (found.some((link) => link.field === field) ? entryId : null)
        const add: Addition = { ...EMPTY_ADDITION, relations: found.flatMap((link) => (link.field === "relation" ? [relationOf({ entryId, label: link.label, type: link.type, since: link.since })] : [])), details: { holder: target("holder"), location: target("location"), bond: "", steps: [] } }
        const { entry, contribution } = contribute(fieldsOf(doc), add, later.fields.get(applied.entryId))
        const made = applied.made ? joinContributions(applied.made, contribution) : contribution
        const edit: Epoch["edit"] = (fields, was, held) => {
            const next = contribute(fields, add, held)
            return { entry: next.entry, contribution: was ? joinContributions(was, next.contribution) : next.contribution }
        }
        done.push(await saveFields(viewer, session, doc, entry, { source, item: item._id, made, edit }))
        await items().updateOne(
            { _id: item._id },
            {
                $set: { waiting: item.waiting!.filter((link) => !found.includes(link)), "applied.made": made, updatedAt: Date.now() },
                $inc: { revision: 1 },
            },
            { session },
        )
    }
    return done
}
