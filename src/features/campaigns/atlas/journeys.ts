import type { AtlasPoint, JourneyTrace } from "./schema"
import type { AtlasRouteDto } from "./types"
import { ancestorsOf } from "./tree"

/**
 * As paradas de uma viagem num mapa (DND-140). Recebe só o que o leitor vê: a parada oculta já saiu e nunca é trocada pela cidade
 * onde fica.
 */
interface Place {
    id: string
    parentId: string | null
    entryId: string
}
interface Input {
    nodeId: string
    places: ReadonlyMap<string, Place>
    /** O ponto de cada entrada neste mapa. */
    points: ReadonlyMap<string, AtlasPoint>
    stops: readonly { id: string; entryId: string; title: string }[]
    traces: readonly JourneyTrace[]
    /** A viagem inteira, na ordem original: só há linha entre paradas que nela são vizinhas. */
    order: readonly string[]
}

export function projectRoute({ nodeId, places, points, stops, traces, order }: Input): Omit<AtlasRouteDto, "journeyId"> {
    const byEntry = new Map([...places.values()].map((place) => [place.entryId, place]))
    /** O próprio ponto ou, em outra escala, o do lugar que o contém. O lugar deste mapa não é um ponto dele. */
    const pointOf = (entryId: string): AtlasPoint | null => {
        const own = points.get(entryId)
        if (own) return own
        const place = byEntry.get(entryId)
        if (!place || place.id === nodeId) return null
        for (const parent of ancestorsOf(places, place.id)) {
            if (parent.id === nodeId) return null
            const point = points.get(parent.entryId)
            if (point) return point
        }
        return null
    }
    const groups: (AtlasRouteDto["stops"][number] & { first: string; last: string })[] = []
    stops.forEach(({ id, entryId, title }, i) => {
        const point = pointOf(entryId)
        if (!point) return
        const previous = groups.at(-1)
        if (previous && previous.point.x === point.x && previous.point.y === point.y) {
            previous.numbers.push(i + 1)
            if (!previous.titles.includes(title)) previous.titles.push(title)
            previous.last = id
        } else groups.push({ point, numbers: [i + 1], titles: [title], first: id, last: id })
    })
    const lines = groups.slice(1).flatMap((next, i) => {
        const from = groups[i]!
        // Ninguém foi direto de uma à outra: a linha se interrompe.
        if (order.indexOf(next.first) !== order.indexOf(from.last) + 1) return []
        const drawn = traces.find((trace) => trace.nodeId === nodeId && trace.from === from.last && trace.to === next.first)
        return [[from.point, ...(drawn?.points ?? []), next.point]]
    })
    return { stops: groups.map(({ point, numbers, titles }) => ({ point, numbers, titles })), lines }
}

/** Só os traçados entre paradas que ainda são vizinhas. */
export function keepTraces(traces: readonly JourneyTrace[], stops: readonly { id: string }[]): JourneyTrace[] {
    const next = new Map(stops.slice(0, -1).map((stop, i) => [stop.id, stops[i + 1]!.id]))
    return traces.filter((trace) => next.get(trace.from) === trace.to)
}

/** "3", "3–5" ou "2, 7". */
export function stopNumbers(numbers: readonly number[]): string {
    const runs: [number, number][] = []
    for (const n of numbers) {
        const run = runs.at(-1)
        if (run && run[1] === n - 1) run[1] = n
        else runs.push([n, n])
    }
    return runs.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(", ")
}
