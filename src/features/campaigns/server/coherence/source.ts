import mongoose from "mongoose"
import { contextOf, type Context } from "../../coherence/context"
import type { CoherenceBase, Delivery, Entry, Journey, Knowledge } from "../../coherence/types"
import { unitsOf, type CoherenceUnit } from "../../coherence/units"
import { detailsOf } from "../../journal/details"
import { AtlasJourneys, AtlasNodes } from "../../models/atlas"
import { coherenceReadings } from "../../models/coherence"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { JournalKnowledge, type JournalKnowledgeDoc } from "../../models/knowledge"
import { rewards } from "../../models/rewards"
import { loadStory } from "../arcs/source"
import { loadDivergenceSource } from "../divergence/source"
import { loadBoard } from "../reconcile/board"
import { readEncounters } from "./encounters"

/** Tudo o que a verificação lê (DND-143), de uma vez. Só lê: abrir a tela, verificar ou simular nunca muda a campanha. */

const PARTY = "party"
export async function loadEntries(campaignId: string): Promise<Map<string, Entry>> {
    const rows = await JournalEntries.find({ campaignId, deletedAt: null }).select({ kind: 1, visibility: 1, "draft.title": 1, "draft.status": 1, "draft.body": 1, "draft.aliases": 1, "draft.relations": 1, "draft.details": 1, "draft.subject": 1 }).sort({ _id: 1 }).lean<Pick<JournalEntryDoc, "_id" | "kind" | "visibility" | "draft">[]>()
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
async function loadKnowledge(campaignId: string, entries: ReadonlyMap<string, Entry>): Promise<Knowledge[]> {
    const rows = await JournalKnowledge.find({ campaignId, deletedAt: null }).select({ entryId: 1, kind: 1, text: 1, identity: 1, shown: 1, truth: 1, npcs: 1, "grants.to": 1 }).sort({ _id: 1 }).lean<JournalKnowledgeDoc[]>()
    return rows.flatMap(({ _id, entryId, kind, text, identity, shown, truth, npcs, grants }) =>
        entries.has(entryId) ? [{ id: String(_id), entryId, kind, text, shown, truth, reveals: identity ? { ...(identity.alias ? { alias: identity.alias } : {}), ...(identity.entryId ? { entryId: identity.entryId } : {}) } : null, npcs, released: grants.length > 0, party: grants.some((row) => row.to === PARTY) }] : [],
    )
}
async function loadDeliveries(campaignId: string): Promise<Delivery[]> {
    const rows = await rewards().find({ campaignId }).sort({ _id: 1 }).toArray()
    return rows.flatMap((doc) => Object.values(doc.lines).flatMap(({ ref, holdings }) => (ref?.type === "entry" && holdings.length ? [{ blockId: doc._id, entryId: ref.id, title: doc.title, holders: holdings.map(({ characterId, name }) => ({ characterId, name })) }] : [])))
}
async function loadAtlas(campaignId: string, entries: ReadonlyMap<string, Entry>): Promise<{ journeys: Journey[]; regions: Map<string, string> }> {
    const [routes, places] = await Promise.all([
        AtlasJourneys.find({ campaignId }).select({ name: 1, stops: 1 }).sort({ _id: 1 }).lean(),
        AtlasNodes.find({ campaignId }).select({ entryId: 1, parentId: 1 }).lean(),
    ])
    const entryOf = new Map(places.map((row) => [String(row._id), row.entryId]))
    return {
        journeys: routes.map((row) => ({ id: String(row._id), name: row.name, stops: row.stops.map(({ entryId }) => ({ entryId, title: entries.get(entryId)?.title ?? "" })) })),
        regions: new Map(places.flatMap((row) => (row.parentId && entryOf.has(row.parentId) ? [[row.entryId, entryOf.get(row.parentId)!] as const] : []))),
    }
}

export interface CoherenceSource {
    base: CoherenceBase
    context: Context
    units: CoherenceUnit[]
    /** O que a IA ainda não leu, ou leu antes de mudar. */
    unread: CoherenceUnit[]
}
export async function loadCoherence(campaignId: string): Promise<CoherenceSource> {
    const entries = await loadEntries(campaignId)
    const [{ board, targets }, divergence, story, knowledge, deliveries, atlas, stored] = await Promise.all([
        loadBoard(campaignId),
        loadDivergenceSource(campaignId),
        loadStory(campaignId),
        loadKnowledge(campaignId, entries),
        loadDeliveries(campaignId),
        loadAtlas(campaignId, entries),
        coherenceReadings().find({ campaignId }).toArray(),
    ])
    // Uma sessão sem transação: a leitura do elenco a exige, e aqui não há nada para gravar.
    const session = await mongoose.startSession()
    const encounters = await readEncounters(campaignId, board, targets, session).finally(() => session.endSession())
    const base: CoherenceBase = { board, targets, entries, knowledge, deliveries, ...atlas, encounters, story, calendar: story.time.calendar, divergence, readings: [] }
    const context = contextOf(base)
    const units = unitsOf(context)
    const read = new Map(stored.map((row) => [row.unit, row]))
    const valid = units.flatMap((unit) => (read.get(unit.id)?.stamp === unit.stamp ? [read.get(unit.id)!] : []))
    const readings = valid.flatMap((row) => row.readings)
    const known = new Set(valid.map((row) => row.unit))
    return { base: { ...base, readings }, context: { ...context, readings }, units, unread: units.filter((unit) => !known.has(unit.id)) }
}
