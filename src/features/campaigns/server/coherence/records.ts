import type { ClientSession } from "mongoose"
import type { Delivery, Entry, Journey, Knowledge } from "../../coherence/types"
import { detailsOf } from "../../journal/details"
import { AtlasJourneys, AtlasNodes } from "../../models/atlas"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { JournalKnowledge, type JournalKnowledgeDoc } from "../../models/knowledge"
import { rewards } from "../../models/rewards"

/** O diário, o conhecimento, as entregas e as viagens como a verificação os lê (DND-143). Com `session`, da mesma revisão da transação. */
const PARTY = "party"
export async function loadEntries(campaignId: string, session: ClientSession | null = null): Promise<Map<string, Entry>> {
    const rows = await JournalEntries.find({ campaignId, deletedAt: null }).select({ kind: 1, visibility: 1, "draft.title": 1, "draft.status": 1, "draft.body": 1, "draft.aliases": 1, "draft.relations": 1, "draft.details": 1, "draft.subject": 1 }).sort({ _id: 1 }).session(session).lean<Pick<JournalEntryDoc, "_id" | "kind" | "visibility" | "draft">[]>()
    return new Map(
        rows.map(({ _id, kind, visibility, draft }) => {
            const details = detailsOf(kind, draft.details)
            const id = String(_id)
            return [
                id,
                {
                    id,
                    kind,
                    title: draft.title,
                    status: draft.status,
                    aliases: draft.aliases ?? [],
                    relations: draft.relations ?? [],
                    holder: details?.holder ?? null,
                    steps: details?.steps ?? [],
                    scope: details?.scope ?? null,
                    location: details?.location ?? null,
                    motivation: details?.motivation ?? "",
                    roleplay: details?.roleplay ?? "",
                    bond: details?.bond ?? "",
                    body: draft.body,
                    masterOnly: visibility.mode === "master",
                    characterId: draft.subject?.kind === "character" ? draft.subject.id : null,
                },
            ]
        }),
    )
}
export async function loadKnowledge(campaignId: string, entries: ReadonlyMap<string, Entry>, session: ClientSession | null = null): Promise<Knowledge[]> {
    const rows = await JournalKnowledge.find({ campaignId, deletedAt: null }).select({ entryId: 1, kind: 1, text: 1, identity: 1, shown: 1, truth: 1, npcs: 1, "grants.to": 1 }).sort({ _id: 1 }).session(session).lean<JournalKnowledgeDoc[]>()
    return rows.flatMap(({ _id, entryId, kind, text, identity, shown, truth, npcs, grants }) =>
        entries.has(entryId) ? [{ id: String(_id), entryId, kind, text, shown, truth, reveals: identity ? { ...(identity.alias ? { alias: identity.alias } : {}), ...(identity.entryId ? { entryId: identity.entryId } : {}) } : null, npcs, released: grants.length > 0, party: grants.some((row) => row.to === PARTY) }] : [],
    )
}
export async function loadDeliveries(campaignId: string, session?: ClientSession): Promise<Delivery[]> {
    const rows = await rewards().find({ campaignId }, { session }).sort({ _id: 1 }).toArray()
    return rows.flatMap((doc) => Object.values(doc.lines).flatMap(({ ref, holdings }) => (ref?.type === "entry" && holdings.length ? [{ blockId: doc._id, entryId: ref.id, title: doc.title, holders: holdings.map(({ characterId, name }) => ({ characterId, name })) }] : [])))
}
export async function loadJourneys(campaignId: string, entries: ReadonlyMap<string, Entry>, session: ClientSession | null = null): Promise<Journey[]> {
    const routes = await AtlasJourneys.find({ campaignId }).select({ name: 1, stops: 1 }).sort({ _id: 1 }).session(session).lean()
    return routes.map((row) => ({ id: String(row._id), name: row.name, stops: row.stops.map(({ entryId }) => ({ entryId, title: entries.get(entryId)?.title ?? "" })) }))
}
/** O lugar do atlas que contém cada local. */
export async function loadRegions(campaignId: string): Promise<Map<string, string>> {
    const places = await AtlasNodes.find({ campaignId }).select({ entryId: 1, parentId: 1 }).lean()
    const entryOf = new Map(places.map((row) => [String(row._id), row.entryId]))
    return new Map(places.flatMap((row) => (row.parentId && entryOf.has(row.parentId) ? [[row.entryId, entryOf.get(row.parentId)!] as const] : [])))
}
