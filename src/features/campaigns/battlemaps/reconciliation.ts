import { span, wallsOf } from "../barriers/geometry"
import { emptyGraph, type Graph } from "../barriers/schema"
import { fingerprint } from "./alignment"
import { append } from "./geometry"
import { intersects } from "./validation"

export function portals(g: Graph) {
    const lines = wallsOf(g)
    return g.doors.map((o) => ({ ...o, ...span(lines.get(o.wall)!, o) }))
}

/** A cena conserva os IDs e estados das paredes equivalentes. Só os novos elementos recebem UUIDs. */
export function reconcile(before: Graph, incoming: Graph, replace: boolean) {
    const result = replace ? emptyGraph() : structuredClone(before)
    result.enabled = before.enabled
    const existing = wallsOf(before),
        prior = new Map([...existing].map(([id, s]) => [fingerprint(s), id])),
        kind = (g: Graph, id: string) => !!g.walls.find((w) => w.id === id)!.void
    let preserved = 0,
        conflicts = 0
    for (const [id, s] of wallsOf(incoming)) {
        const old = prior.get(fingerprint(s))
        const doors = incoming.doors.filter((o) => o.wall === id)
        if (!replace && old) {
            preserved++
            const priorDoors = before.doors.filter((o) => o.wall === old)
            if (
                kind(before, old) !== kind(incoming, id) ||
                priorDoors.length !== doors.length ||
                doors.some(
                    (o) =>
                        !priorDoors.some(
                            (p) =>
                                fingerprint(span(existing.get(old)!, p)) === fingerprint(span(s, o)) &&
                                p.secret === o.secret &&
                                p.open === o.open &&
                                p.locked === o.locked,
                        ),
                )
            )
                conflicts++
            continue
        }
        if (!replace && [...existing.values()].some((t) => intersects(s, t))) conflicts++
        append(
            result,
            s,
            doors.map((o) => [o.start, o.end]),
        )
        if (kind(incoming, id)) result.walls.at(-1)!.void = true
        doors.forEach(({ locked, open, secret }, n) =>
            Object.assign(result.doors[result.doors.length - doors.length + n], { locked, open, secret }),
        )
    }
    return {
        graph: result,
        preserved: replace ? 0 : before.walls.length,
        added: incoming.walls.length - preserved,
        removed: replace ? before.walls.length : 0,
        conflicts,
    }
}
