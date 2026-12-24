import { hasHappened } from "../plan/view"
import { relationOf } from "../journal/relations"
import { stampOf } from "./text"
import { PLACE_KINDS, type CoherenceBase, type Place } from "./types"

/** Em que um ajuste pedido pelo mestre se apoia (DND-143). Se isto muda, o pedido envelhece. Módulo puro. */
export type BasisInput = Pick<CoherenceBase, "entries" | "knowledge" | "deliveries" | "journeys"> & { board: Pick<CoherenceBase["board"], "content" | "lived" | "table">; story: Pick<CoherenceBase["story"], "spans" | "dates" | "clocks"> }
function stateOf({ board, entries, knowledge, deliveries, journeys, story }: BasisInput, { kind, id }: Place): unknown {
    if (kind === "entry") {
        const entry = entries.get(id)
        if (!entry) return null
        const { title, status, aliases, relations, holder, steps, masterOnly } = entry
        return [title, status, aliases, relations.map((row) => relationOf(row)), holder, steps, masterOnly, deliveries.filter((row) => row.entryId === id).map((row) => row.holders.map((holder) => holder.characterId))]
    }
    if (kind === "knowledge") {
        const row = knowledge.find((item) => item.id === id)
        return row ? [row.text, row.shown, row.truth, row.npcs, row.released] : null
    }
    if (kind === "span") return id === "now" ? story.spans.reduce((sum, span) => sum + (span.hours ?? 0), 0) : (story.spans.find((span) => span.id === id)?.hours ?? null)
    if (kind === "date") {
        const date = story.dates.find((row) => row.id === id)
        return date ? [date.start, date.end, date.certainty, date.nodeId] : null
    }
    if (kind === "clock") {
        const clock = story.clocks.find((row) => row.id === id)
        return clock ? [clock.title, clock.deadline, clock.effect] : null
    }
    if (kind === "journey") return journeys.find((row) => row.id === id)?.stops.map((stop) => stop.entryId) ?? null
    const node = board.content.nodes.find((row) => row.id === id)
    return node ? [node.title, node.requires, board.table.skipped.has(id), board.table.done.has(id) || hasHappened(node, board.lived)] : null
}
/** O texto dos próprios itens a ajustar fica de fora: aplicar o ajuste não reabre o pedido. */
export function basisOf(places: readonly Place[], targets: readonly string[]): Place[] {
    const rows = places.filter(({ kind, id }) => kind !== "target" && kind !== "encounter" && !targets.includes(id))
    return [...new Map(rows.map(({ kind, id }) => [`${kind}:${id}`, { kind, id }])).values()].sort((a, b) => PLACE_KINDS.indexOf(a.kind) - PLACE_KINDS.indexOf(b.kind) || (a.id < b.id ? -1 : 1))
}
export const basisStamp = (base: BasisInput, basis: readonly Place[]) => stampOf(basis.map((place) => [place.kind, place.id, stateOf(base, place)]))
