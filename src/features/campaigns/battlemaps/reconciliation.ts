import { setWallKind, span, wallKind, wallsOf } from "../barriers/geometry"
import { emptyGraph, type Graph } from "../barriers/schema"
import { fingerprint } from "./alignment"
import { append } from "./geometry"
import { intersects } from "./validation"

export function portals(g: Graph) {
    const lines = wallsOf(g)
    return g.doors.map((o) => ({ ...o, ...span(lines.get(o.wall)!, o) }))
}

/**
 * A cena conserva os IDs, estados e tipos das paredes equivalentes. Só os novos elementos recebem UUIDs. Entre comum e invisível vale o
 * tipo da cena, que o mestre pode ter revisado (DND-162); `retyped` conta quantas. Beirada de vazio no lugar de parede é conflito.
 */
export function reconcile(before: Graph, incoming: Graph, replace: boolean) {
    const result = replace ? emptyGraph() : structuredClone(before)
    result.enabled = before.enabled
    const existing = wallsOf(before),
        prior = new Map([...existing].map(([id, s]) => [fingerprint(s), id])),
        kinds = (g: Graph) => new Map(g.walls.map((w) => [w.id, wallKind(w)])),
        [own, next] = [kinds(before), kinds(incoming)]
    let preserved = 0,
        retyped = 0,
        conflicts = 0
    for (const [id, s] of wallsOf(incoming)) {
        const old = prior.get(fingerprint(s))
        const doors = incoming.doors.filter((o) => o.wall === id)
        if (!replace && old) {
            preserved++
            const [mine, theirs] = [own.get(old)!, next.get(id)!],
                edge = (mine === "edge") !== (theirs === "edge")
            if (mine !== theirs && !edge) retyped++
            const priorDoors = before.doors.filter((o) => o.wall === old)
            if (
                edge ||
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
        setWallKind(result.walls.at(-1)!, next.get(id)!)
        doors.forEach(({ locked, open, secret }, n) =>
            Object.assign(result.doors[result.doors.length - doors.length + n], { locked, open, secret }),
        )
    }
    return {
        graph: result,
        preserved: replace ? 0 : before.walls.length,
        added: incoming.walls.length - preserved,
        removed: replace ? before.walls.length : 0,
        retyped,
        conflicts,
    }
}
