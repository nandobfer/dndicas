import mongoose from "mongoose"
import { contextOf, type Context } from "../../coherence/context"
import type { CoherenceBase } from "../../coherence/types"
import { unitsOf, type CoherenceUnit } from "../../coherence/units"
import { coherenceReadings } from "../../models/coherence"
import { loadStory } from "../arcs/source"
import { loadDivergenceSource } from "../divergence/source"
import { loadBoard, type Loaded } from "../reconcile/board"
import { readEncounters } from "./encounters"
import { loadDeliveries, loadEntries, loadJourneys, loadKnowledge, loadRegions } from "./records"

/** Tudo o que a verificação lê (DND-143), de uma vez. Só lê: abrir a tela, verificar ou simular nunca muda a campanha. */

export interface CoherenceSource {
    loaded: Loaded
    base: CoherenceBase
    context: Context
    units: CoherenceUnit[]
    /** O que a IA ainda não leu, ou leu antes de mudar. */
    unread: CoherenceUnit[]
}
export async function loadCoherence(campaignId: string): Promise<CoherenceSource> {
    const entries = await loadEntries(campaignId)
    const [loaded, divergence, story, knowledge, deliveries, journeys, regions, stored] = await Promise.all([
        loadBoard(campaignId),
        loadDivergenceSource(campaignId),
        loadStory(campaignId),
        loadKnowledge(campaignId, entries),
        loadDeliveries(campaignId),
        loadJourneys(campaignId, entries),
        loadRegions(campaignId),
        coherenceReadings().find({ campaignId }).toArray(),
    ])
    const { board, targets } = loaded
    // Uma sessão sem transação: a leitura do elenco a exige, e aqui não há nada para gravar.
    const session = await mongoose.startSession()
    const encounters = await readEncounters(campaignId, board, targets, session).finally(() => session.endSession())
    const base: CoherenceBase = { board, targets, entries, knowledge, deliveries, journeys, regions, encounters, story, calendar: story.time.calendar, divergence, readings: [] }
    const context = contextOf(base)
    const units = unitsOf(context)
    const read = new Map(stored.map((row) => [row.unit, row]))
    const valid = units.flatMap((unit) => (read.get(unit.id)?.stamp === unit.stamp ? [read.get(unit.id)!] : []))
    const readings = valid.flatMap((row) => row.readings)
    const known = new Set(valid.map((row) => row.unit))
    return { loaded, base: { ...base, readings }, context: { ...context, readings }, units, unread: units.filter((unit) => !known.has(unit.id)) }
}
