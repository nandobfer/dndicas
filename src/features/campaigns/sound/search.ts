import { normalizeSearch } from "../recordings/transcript-types"
import { factoryTracks, kindLabels, type Channel, type Track } from "./schema"

export type SoundFilter = { query: string; category: string; kind: Channel | "all"; situation: string; emotion: string; intensity: string }
const musicDefaults = { situation: "all", emotion: "all", intensity: "all" }
export const noFilter: SoundFilter = { query: "", category: "all", kind: "all", ...musicDefaults }
const fields = ["category", "situation", "emotion", "intensity"] as const
export const filtering = (f: SoundFilter) => !!f.query.trim() || f.kind !== "all" || fields.some((key) => f[key] !== "all")

function optionsFor(key: (typeof fields)[number], kind: SoundFilter["kind"] = "all") {
    const values = factoryTracks.filter((t) => kind === "all" || t.kind === kind).map((t) => t[key])
    const options = [...new Set(values.filter((value): value is string => !!value))]
    if (key === "intensity") return ["Baixa", "Média", "Alta"].filter((value) => options.includes(value))
    return key === "category" ? options : options.sort((a, b) => a.localeCompare(b, "pt-BR"))
}

export const libraryCategories = {
    all: optionsFor("category"),
    musica: optionsFor("category", "musica"),
    ambiente: optionsFor("category", "ambiente"),
}
export const musicOptions = { situation: optionsFor("situation"), emotion: optionsFor("emotion"), intensity: optionsFor("intensity") }

export function changeField(filter: SoundFilter, key: (typeof fields)[number], value: string): SoundFilter {
    const resetMusic = key === "category" && libraryCategories.ambiente.includes(value)
    return { ...filter, ...(resetMusic ? musicDefaults : {}), [key]: value }
}

/** Trocar de canal conserva o texto, mas nunca deixa um filtro de música escondido no ambiente. */
export function changeKind(filter: SoundFilter, kind: SoundFilter["kind"]): SoundFilter {
    const category = libraryCategories[kind].includes(filter.category) ? filter.category : "all"
    return { ...filter, kind, category, ...(kind === "ambiente" ? musicDefaults : {}) }
}

/** Cada palavra da busca precisa aparecer no nome, cenário, categoria, tipo ou palavras-chave. */
export function searchTracks<T extends Track>(tracks: T[], filter: SoundFilter): T[] {
    const words = normalizeSearch(filter.query).split(/\s+/).filter(Boolean)
    return tracks.filter((track) => {
        if (filter.kind !== "all" && track.kind !== filter.kind) return false
        if (fields.some((key) => filter[key] !== "all" && track[key] !== filter[key])) return false
        const text = normalizeSearch([track.title, track.scene, kindLabels[track.kind], ...fields.map((key) => track[key]), ...track.tags].filter(Boolean).join(" "))
        return words.every((word) => text.includes(word))
    })
}
