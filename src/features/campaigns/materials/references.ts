import type { MaterialRef } from "./types"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const isMaterialId = (value: string | null | undefined): value is string => UUID.test(value ?? "")

/** Lugar dentro da versão, como vai na URL: `12`, `12:340-352` (trecho) ou `7@95000` (instante). */
export type MaterialPlace = Pick<MaterialRef, "part" | "start" | "end" | "at">

export function formatPlace({ part, start, end, at }: MaterialPlace): string {
    return `${part}${start !== undefined ? `:${start}-${end ?? start}` : ""}${at !== undefined ? `@${at}` : ""}`
}

export function parsePlace(value: string | null | undefined): MaterialPlace | null {
    const match = /^(\d{1,5})(?::(\d{1,6})-(\d{1,6}))?(?:@(\d{1,9}))?$/.exec(value ?? "")
    if (!match || Number(match[1]) < 1) return null
    const place: MaterialPlace = { part: Number(match[1]) }
    if (match[2] && Number(match[3]) >= Number(match[2])) Object.assign(place, { start: Number(match[2]), end: Number(match[3]) })
    if (match[4]) place.at = Number(match[4])
    return place
}

export const clock = (ms: number) => {
    const total = Math.floor(ms / 1000)
    const [h, m, s] = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60]
    return `${h ? `${h}:` : ""}${String(m).padStart(h ? 2 : 1, "0")}:${String(s).padStart(2, "0")}`
}
