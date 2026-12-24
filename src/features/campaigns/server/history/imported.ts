import type { HistoryItem, HistorySource } from "../../history/types"
import type { HistoryConfig } from "../../models/history"

/** O que a própria reconstrução já escreveu (DND-145): uma rodada nova não pode ler a anterior como se fosse fonte. Módulo puro. */
type Items = readonly Pick<HistoryItem, "kind" | "applied" | "sources">[]

/** Texto de cada entrada sem o que os itens dados puseram nela. */
export function ownText(items: Items) {
    const written = new Map<string, string[]>()
    for (const { applied } of items) if (applied?.entry?.made.text) written.set(applied.entry.id, [...(written.get(applied.entry.id) ?? []), applied.entry.made.text])
    return {
        has: (entryId: string) => written.has(entryId),
        of: (entryId: string, body: string) => (written.get(entryId) ?? []).reduce((text, part) => text.replace(part, () => ""), body).replace(/\n{3,}/g, "\n\n").trim(),
    }
}

const isRead = (source: HistorySource, config: HistoryConfig) => {
    if (source.kind === "material") return config.materials.some((row) => row.materialId === source.materialId)
    return source.kind === "entry" ? config.journal : config[source.kind === "play" ? "plays" : source.kind === "analysis" ? "analyses" : "notes"].includes(source.id)
}
/** Itens cujas fontes serão todas lidas de novo: a IA reescreve o texto deles inteiro, em vez de só completar. */
export const rereadItems = <T extends Items[number]>(items: readonly T[], config: HistoryConfig): T[] => items.filter((item) => item.sources.length > 0 && item.sources.every((source) => isRead(source, config)))
