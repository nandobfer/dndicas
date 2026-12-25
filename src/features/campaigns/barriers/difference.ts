import { fingerprint } from "../battlemaps/alignment"
import { portals } from "../battlemaps/reconciliation"
import { revertedSettings } from "./discard"
import { wallKind, wallsOf } from "./geometry"
import type { Graph } from "./schema"

const wallKeys = (g: Graph) => {
    const kinds = new Map(g.walls.map((w) => [w.id, wallKind(w)]))
    return new Map([...wallsOf(g)].map(([id, s]) => [fingerprint(s), kinds.get(id)]))
}
const doorKeys = (g: Graph) => new Set(portals(g).map((o) => `${fingerprint(o)}|${o.open}|${o.locked}|${o.secret}`))
const differ = (a: Set<string>, b: Set<string>) => [...a].filter((k) => !b.has(k)).length + [...b].filter((k) => !a.has(k)).length

/** Paredes no lugar de outras e as que continuam no lugar com outro tipo. */
function wallsBetween(draft: Graph, live: Graph) {
    const [a, b] = [wallKeys(draft), wallKeys(live)]
    return differ(new Set(a.keys()), new Set(b.keys())) + [...a].filter(([key, kind]) => b.has(key) && b.get(key) !== kind).length
}

/** Paredes, portas e configurações em que duas versões da geometria diferem, sem contar trocas de identificador. */
export const graphDifference = (draft: Graph, live: Graph) => ({
    walls: wallsBetween(draft, live),
    doors: differ(doorKeys(draft), doorKeys(live)),
    settings: revertedSettings(draft, live),
})
