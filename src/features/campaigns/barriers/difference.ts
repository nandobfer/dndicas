import { fingerprint } from "../battlemaps/alignment"
import { portals } from "../battlemaps/reconciliation"
import { revertedSettings } from "./discard"
import { wallsOf } from "./geometry"
import type { Graph } from "./schema"

const wallKeys = (g: Graph) => new Set([...wallsOf(g).values()].map(fingerprint))
const doorKeys = (g: Graph) => new Set(portals(g).map((o) => `${fingerprint(o)}|${o.open}|${o.locked}|${o.secret}`))
const differ = (a: Set<string>, b: Set<string>) => [...a].filter((k) => !b.has(k)).length + [...b].filter((k) => !a.has(k)).length

/** Paredes, portas e configurações em que duas versões da geometria diferem, sem contar trocas de identificador. */
export const graphDifference = (draft: Graph, live: Graph) => ({
    walls: differ(wallKeys(draft), wallKeys(live)),
    doors: differ(doorKeys(draft), doorKeys(live)),
    settings: revertedSettings(draft, live),
})
