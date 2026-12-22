import { normalizeSearch } from "../recordings/transcript-types"
import { kindLabels, type Kind, type Track } from "./schema"

export type SoundFilter = { query: string; category: string; kind: Kind | "all" }
export const noFilter: SoundFilter = { query: "", category: "all", kind: "all" }
export const filtering = (f: SoundFilter) => !!f.query.trim() || f.category !== "all" || f.kind !== "all"

/** Cada palavra da busca precisa aparecer no nome, cenário, categoria, tipo ou palavras-chave. */
export function searchTracks<T extends Track>(tracks: T[], { query, category, kind }: SoundFilter): T[] {
    const words = normalizeSearch(query).split(/\s+/).filter(Boolean)
    return tracks.filter((track) => {
        if (kind !== "all" && track.kind !== kind) return false
        if (category !== "all" && track.category !== category) return false
        const text = normalizeSearch([track.title, track.scene, track.category, kindLabels[track.kind], ...track.tags].filter(Boolean).join(" "))
        return words.every((word) => text.includes(word))
    })
}
