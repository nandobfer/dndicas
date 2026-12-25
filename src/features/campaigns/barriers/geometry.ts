import { add, worldToGrid, gridToWorld, type Point } from "../maps/geometry"
import type { Grid } from "../maps/schema"
import type { Graph, Segment, Wall, Door } from "./schema"

export const diff = (a: Point, b: Point) => add(a, b, -1)
export const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y
export const length = (a: Point) => Math.hypot(a.x, a.y)
export const at = ({ a, b }: Segment, t: number) => add(a, diff(b, a), t)
export function projectPointToSegment(p: Point, s: Segment) {
    const v = diff(s.b, s.a),
        t = Math.max(0, Math.min(1, dot(diff(p, s.a), v) / (dot(v, v) || 1))),
        point = at(s, t)
    return { t, point, distance: length(diff(p, point)) }
}
export function wallsOf(g: Graph) {
    const vertices = new Map(g.vertices.map((v) => [v.id, { x: v.x, y: v.y }]))
    return new Map(g.walls.map((w) => [w.id, { a: vertices.get(w.a)!, b: vertices.get(w.b)! }]))
}
export const span = (s: Segment, d: Door) => ({ a: at(s, d.start), b: at(s, d.end) })
export function snapBarrierPoint(g: Graph, p: Point, grid: Grid, zoom: number, free: boolean, ignore?: string) {
    if (free) return p
    const r = Math.min(8 / zoom, grid.size / 4)
    const v = g.vertices.find((v) => v.id !== ignore && length(diff(v, p)) <= r)
    if (v) return { x: v.x, y: v.y }
    const lines = wallsOf(g)
    for (const w of g.walls) {
        if (w.id === ignore || w.a === ignore || w.b === ignore) continue
        const q = projectPointToSegment(p, lines.get(w.id)!)
        if (q.distance <= r) return q.point
    }
    if (!grid.enabled) return p
    const q = worldToGrid(grid, p),
        cross = gridToWorld(grid, { x: Math.round(q.x), y: Math.round(q.y) })
    return length(diff(p, cross)) <= r ? cross : p
}
/** `solid`: parede comum. `clear`: parede invisível. `edge`: beirada de um vazio. Só a comum tapa a visão e a luz. */
export type WallKind = "solid" | "clear" | "edge"
export const wallKind = (w: Pick<Wall, "void" | "seeThrough">): WallKind => (w.void ? "edge" : w.seeThrough ? "clear" : "solid")
/** Troca o tipo sem deixar o campo anterior para trás, nem como `undefined`. */
export function setWallKind(w: Wall, kind: WallKind) {
    delete w.void
    delete w.seeThrough
    if (kind === "edge") w.void = true
    if (kind === "clear") w.seeThrough = true
}
/** Tudo o que impede a passagem, inclusive a beirada de um vazio e a parede invisível. */
export function resolveBlockingSegments(g: Graph) {
    const lines = wallsOf(g),
        result: Segment[] = []
    const openings = new Map<Wall["id"], Door[]>()
    for (const d of g.doors) if (d.open && !d.locked) openings.set(d.wall, [...(openings.get(d.wall) ?? []), d])
    for (const [id, s] of lines) {
        let start = 0
        for (const d of (openings.get(id) ?? []).sort((a, b) => a.start - b.start)) {
            if (d.start > start) result.push({ a: at(s, start), b: at(s, d.start) })
            start = d.end
        }
        if (start < 1) result.push({ a: at(s, start), b: s.b })
    }
    return result
}
/** Só o que também tapa a visão e a luz. */
export const resolveSightSegments = (g: Graph) => resolveBlockingSegments({ ...g, walls: g.walls.filter((w) => wallKind(w) === "solid") })
/** Só o que impede a passagem sem tapar a visão. */
export const resolveVoidSegments = (g: Graph) => resolveBlockingSegments({ ...g, walls: g.walls.filter((w) => wallKind(w) !== "solid") })
