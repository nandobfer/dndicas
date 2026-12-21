import { clock, type Detail } from "./types"
import { duration, type TranscriptLine } from "./transcript-types"

/**
 * Linha do tempo da transcrição (DND-101). Função pura usada pela tela: agrupa as falas simultâneas (sobreposição de
 * tempo entre falantes diferentes) e intercala os divisores de silêncio, pausa da gravação e lacuna de áudio.
 */

export const SILENCE_DIVIDER = 20000

export type TimelineItem =
    | { type: "lines"; key: string; at: number; lines: TranscriptLine[] }
    | { type: "silence"; key: string; at: number; length: number; label: string }
    | { type: "pause"; key: string; at: number; length: number; label: string }
    | { type: "gap"; key: string; at: number; end: number; member: string; label: string }

export function sortLines(lines: readonly TranscriptLine[]) {
    return [...lines].sort((a, b) => a.at - b.at || a.member.localeCompare(b.member) || a.id.localeCompare(b.id))
}

/** Agrupa linhas que se sobrepõem no tempo; um grupo só tem mais de uma linha se houver falantes diferentes. */
export function simultaneous(lines: readonly TranscriptLine[]): TranscriptLine[][] {
    const groups: { end: number; lines: TranscriptLine[] }[] = []
    for (const line of sortLines(lines)) {
        const last = groups.at(-1)
        if (last && line.at < last.end && last.lines.some((x) => x.member !== line.member)) {
            last.lines.push(line)
            last.end = Math.max(last.end, line.end)
        } else groups.push({ end: line.end, lines: [line] })
    }
    return groups.map((g) => g.lines)
}

export function buildTimeline(lines: readonly TranscriptLine[], r: Pick<Detail, "startedAt" | "intervals" | "segments" | "people">): TimelineItem[] {
    const items: TimelineItem[] = []
    const groups = simultaneous(lines)
    const intervals = r.intervals.filter((i) => i.end !== undefined) as { start: number; end: number }[]
    const name = (member: string) => r.people.find((p) => p.id === member)?.name ?? "Participante"
    const dividers: TimelineItem[] = []
    for (let k = 1; k < intervals.length; k++) {
        const at = intervals[k - 1]!.end,
            length = intervals[k]!.start - at
        if (length > 0) dividers.push({ type: "pause", key: `pause:${k}`, at, length, label: `Gravação pausada · ${duration(length)}` })
    }
    for (const s of r.segments)
        if (s.gap && s.end > s.start)
            dividers.push({
                type: "gap",
                key: `gap:${s.id}`,
                at: s.start,
                end: s.end,
                member: s.member,
                label: `Lacuna · áudio de ${name(s.member)} indisponível ${clock(s.start - r.startedAt)}–${clock(s.end - r.startedAt)}`,
            })
    // Silêncio: nenhuma linha por mais do que o limiar, dentro de um intervalo gravado.
    let cursor = intervals[0]?.start ?? r.startedAt
    for (const g of groups) {
        const at = g[0]!.at
        const interval = intervals.find((i) => i.start <= at && at <= i.end)
        const from = interval ? Math.max(cursor, interval.start) : cursor
        if (interval && at - from >= SILENCE_DIVIDER) dividers.push({ type: "silence", key: `silence:${g[0]!.id}`, at: from, length: at - from, label: `Silêncio · ${duration(at - from)}` })
        cursor = Math.max(cursor, ...g.map((x) => x.end))
    }
    for (const g of groups) items.push({ type: "lines", key: g[0]!.id, at: g[0]!.at, lines: g })
    items.push(...dividers)
    const rank = (i: TimelineItem) => (i.type === "lines" ? 1 : 0)
    return items.sort((a, b) => a.at - b.at || rank(a) - rank(b) || a.key.localeCompare(b.key))
}
