import { castMembers } from "../../models/cast"

/** Trechos do roteiro que já viraram ficha, para "Recursos da mesa" (`trecho:linha`). */
export async function castPlaces(campaignId: string, sessionId: string): Promise<Set<string>> {
    const rows = await castMembers().find({ campaignId, sessionId, listed: true }, { projection: { places: 1, slots: 1, sheet: 1 } }).toArray()
    return new Set(rows.flatMap((row) => (row.sheet.choice && row.slots.some((slot) => slot.state === "ready") && !row.slots.some((slot) => slot.state === "pending") ? row.places.map((place) => `${place.blockId}:${place.rowId ?? ""}`) : [])))
}
