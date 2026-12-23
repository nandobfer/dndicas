import type { JournalSource } from "../models/journal"
import { JOURNAL_LIMITS as L } from "./constants"

/** De onde veio o que a entrada conta: um instante gravado ou, sem gravação, a sessão jogada (DND-132). Módulo puro. */
export const sourceSession = (source: JournalSource) => (source.kind === "play" ? source.playId : source.recordingId)
export const sourceKey = (source: JournalSource) => `${source.kind}:${sourceSession(source)}:${source.at ?? ""}:${source.lineId ?? ""}`

/** Cópia limpa, sem os campos que o banco acrescenta. */
export const sourceOf = (source: JournalSource): JournalSource =>
    source.kind === "play" ? { kind: "play", playId: source.playId, at: source.at ?? null, lineId: null } : { kind: "recording", recordingId: source.recordingId, at: source.at ?? null, lineId: source.lineId ?? null }

/** Sem repetir e dentro do limite: a primeira de cada sessão fica, e as demais ocupam o que sobrar. */
export function capSources(sources: JournalSource[], max: number = L.sources): JournalSource[] {
    const all = [...new Map(sources.map((source) => [sourceKey(source), source])).values()]
    if (all.length <= max) return all
    const heads = [...new Map([...all].reverse().map((source) => [sourceSession(source), source])).values()].reverse()
    const kept = new Set(heads.slice(-max))
    for (const source of all) if (kept.size < max) kept.add(source)
    return all.filter((source) => kept.has(source))
}
