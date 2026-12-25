import { equal as same } from "../table/equal"
import { daylight } from "../vision/schema"
import { validateBarrierGraph } from "./graph"
import { graph, type Graph } from "./schema"

export class MergeConflict extends Error {}

function mergeItems<T extends { id: string; revision: number }>(base: T[], next: T[], live: T[]) {
    const result = new Map(live.map((o) => [o.id, o])),
        desired = new Map(next.map((o) => [o.id, o]))
    for (const b of base) {
        const n = desired.get(b.id),
            c = result.get(b.id)
        desired.delete(b.id)
        if (n && same({ ...b, revision: 0 }, { ...n, revision: 0 })) continue
        if (!c) {
            if (!n) continue
            throw new MergeConflict()
        }
        if (!n) {
            if (!same({ ...b, revision: 0 }, { ...c, revision: 0 })) throw new MergeConflict()
            result.delete(b.id)
            continue
        }
        const out = { ...c }
        // Um campo opcional pode existir só de um lado: o tipo da parede entra e sai assim.
        for (const key of new Set([...Object.keys(b), ...Object.keys(n)]) as Set<keyof T>) {
            if (key === "revision" || same(b[key], n[key])) continue
            if (!same(c[key], b[key]) && !same(c[key], n[key])) throw new MergeConflict()
            if (n[key] === undefined) delete out[key]
            else out[key] = n[key]
        }
        result.set(b.id, out)
    }
    for (const o of desired.values()) {
        if (result.has(o.id)) throw new MergeConflict()
        result.set(o.id, o)
    }
    return [...result.values()]
}
/** Aplica sobre `c` o que mudou de `b` para `n`. Lança `MergeConflict` quando os dois lados mudaram no mesmo ponto. */
export function mergeGraph(b: Graph, n: Graph, c: Graph): Graph {
    const normalize = (g: Graph) => ({ manualFog: false, persistent: false, ...(g.ambient ?? daylight) })
    const base = normalize(b),
        next = normalize(n),
        current = normalize(c)
    const ambient = { ...current }
    for (const field of Object.keys({ ...base, ...next }) as (keyof typeof base)[]) {
        if (base[field] === next[field]) continue
        if (current[field] !== base[field] && current[field] !== next[field]) throw new MergeConflict()
        Object.assign(ambient, { [field]: next[field] })
    }
    const result = {
        ...(b.ambient || n.ambient || c.ambient ? { ambient } : {}),
        enabled: b.enabled === n.enabled ? c.enabled : n.enabled,
        vertices: mergeItems(b.vertices, n.vertices, c.vertices),
        walls: mergeItems(b.walls, n.walls, c.walls),
        doors: mergeItems(b.doors, n.doors, c.doors),
    }
    if (!graph.safeParse(result).success || !validateBarrierGraph(result)) throw new MergeConflict()
    return structuredClone(result)
}
