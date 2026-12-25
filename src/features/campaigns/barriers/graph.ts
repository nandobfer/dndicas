import type { Point } from "../maps/geometry"
import { diff, length, projectPointToSegment, setWallKind, wallsOf, type WallKind } from "./geometry"
import type { Graph } from "./schema"

export function validateBarrierGraph(g: Graph) {
    const ids = new Set([...g.vertices, ...g.walls, ...g.doors].map((o) => o.id))
    if (ids.size !== g.vertices.length + g.walls.length + g.doors.length) return false
    const coords = new Set(g.vertices.map((v) => `${v.x}:${v.y}`))
    if (coords.size !== g.vertices.length) return false
    const lines = wallsOf(g),
        pairs = new Set<string>(),
        used = new Set<string>()
    for (const w of g.walls) {
        const s = lines.get(w.id)!,
            key = [w.a, w.b].sort().join(":")
        if (!s.a || !s.b || length(diff(s.a, s.b)) < 1e-6 || pairs.has(key)) return false
        pairs.add(key)
        used.add(w.a)
        used.add(w.b)
    }
    if (used.size !== g.vertices.length) return false
    const ends = new Map<string, number>()
    for (const d of [...g.doors].sort((a, b) => a.start - b.start)) {
        if (!lines.has(d.wall) || d.end - d.start < 1e-7 || d.start < (ends.get(d.wall) ?? 0) || (d.open && d.locked)) return false
        ends.set(d.wall, d.end)
    }
    return true
}

// As operações de edição recebem uma cópia local e um gerador de IDs do chamador.
export function splitWall(g: Graph, id: string, t: number, vertex: string, uid: () => string) {
    const w = g.walls.find((w) => w.id === id)!
    if (t <= 0 || t >= 1 || g.doors.some((d) => d.wall === id && d.start < t && d.end > t))
        throw Error("Escolha um ponto fora do vão da porta.")
    const right = { ...w, id: uid(), a: vertex, revision: 0 }
    w.b = vertex
    g.walls.push(right)
    for (const d of g.doors.filter((d) => d.wall === id)) {
        if (d.end <= t) {
            d.start /= t
            d.end /= t
        } else {
            d.start = (d.start - t) / (1 - t)
            d.end = (d.end - t) / (1 - t)
            d.wall = right.id
        }
    }
}
export function connect(g: Graph, p: Point, uid: () => string, moving?: string) {
    const existing = g.vertices.find((v) => v.id !== moving && length(diff(v, p)) < 1e-6)
    const id = existing?.id ?? moving ?? uid()
    if (moving) {
        g.vertices = g.vertices.filter((v) => v.id !== moving)
        for (const w of g.walls) {
            if (w.a === moving) w.a = id
            if (w.b === moving) w.b = id
        }
    }
    if (!existing) g.vertices.push({ x: p.x, y: p.y, id, revision: 0 })
    for (const [wall, s] of wallsOf(g)) {
        const q = projectPointToSegment(p, s)
        if (q.distance < 1e-6 && q.t > 1e-8 && q.t < 1 - 1e-8) splitWall(g, wall, q.t, id, uid)
    }
    return id
}
export function drawWalls(g: Graph, points: Point[], uid: () => string, kind: WallKind = "solid") {
    let a = connect(g, points[0], uid)
    for (const p of points.slice(1)) {
        const b = connect(g, p, uid)
        if (a !== b) {
            g.walls.push({ id: uid(), a, b, revision: 0 })
            setWallKind(g.walls.at(-1)!, kind)
        }
        a = b
    }
}
/**
 * Contornos do mapa: paredes seguidas, na ordem do traço, até uma ponta solta ou um encontro de três ou mais. Uma beirada de vazio não
 * continua numa parede.
 */
export function contoursOf(g: Graph): string[][] {
    const around = new Map<string, Graph["walls"]>()
    for (const w of g.walls) for (const v of [w.a, w.b]) around.set(v, [...(around.get(v) ?? []), w])
    const used = new Set<string>()
    /** As paredes que seguem de `w` pelo vértice. */
    const walk = (w: Graph["walls"][number], vertex: string) => {
        const found: string[] = []
        for (let here = w, v = vertex; ; ) {
            const next = around.get(v)!.length === 2 ? around.get(v)!.find((o) => o !== here) : undefined
            if (!next || used.has(next.id) || !!next.void !== !!here.void) return found
            used.add(next.id)
            found.push(next.id)
            v = next.a === v ? next.b : next.a
            here = next
        }
    }
    return g.walls.flatMap((w) => {
        if (used.has(w.id)) return []
        used.add(w.id)
        const ahead = walk(w, w.b)
        return [[...walk(w, w.a).reverse(), w.id, ...ahead]]
    })
}
export function removeElement(g: Graph, id: string) {
    g.walls = g.walls.filter((w) => ![w.id, w.a, w.b].includes(id))
    g.vertices = g.vertices.filter((v) => g.walls.some((w) => w.a === v.id || w.b === v.id))
    g.doors = g.doors.filter((d) => d.id !== id && g.walls.some((w) => w.id === d.wall))
}
