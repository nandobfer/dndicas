import type { Target } from "../reconcile/types"
import type { PreparationLocation } from "../world/links"
import type { CoherenceBase, Place } from "./types"

/** Onde cada trecho é lido e corrigido na preparação (DND-143). Módulo puro. */
export type PlaceLocation = Partial<PreparationLocation>
export const placeKey = ({ kind, id }: Place) => `${kind}:${id}`

function targetPlace({ subject, id, placeId }: Target): PlaceLocation {
    if (subject.kind === "node") return { area: "linha-do-tempo", item: id }
    if (subject.kind === "brief") return { area: "linha-do-tempo", prep: placeId, tab: null, proposal: id }
    return { area: "sessoes", script: placeId, cast: false, ready: false, encounter: subject.content.kind === "encounter" ? id : null }
}
/** Nulo: o que havia ali não existe mais. */
export function locatePlace({ targets, knowledge, entries, regions }: Pick<CoherenceBase, "targets" | "knowledge" | "entries" | "regions">, { kind, id }: Place): PlaceLocation | null {
    const record = (entryId: string | undefined): PlaceLocation | null => (entryId && entries.has(entryId) ? { area: "mundo", record: entryId } : null)
    const target = targets.get(id)
    if (kind === "target" || kind === "encounter") return target ? targetPlace(target) : null
    if (kind === "node") return { area: "linha-do-tempo", item: id }
    if (kind === "entry") return record(id)
    if (kind === "knowledge") return record(knowledge.find((row) => row.id === id)?.entryId)
    if (kind === "clock") return { area: "arcos-e-tempo", arcs: "relogios", arc: null }
    if (kind === "span" || kind === "date") return { area: "arcos-e-tempo", arcs: "calendario", arc: null }
    return regions.size || kind === "journey" ? { area: "atlas" } : null
}
