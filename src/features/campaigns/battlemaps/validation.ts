import { graph, type Graph, type Segment } from "../barriers/schema"
import { validateBarrierGraph } from "../barriers/graph"
import { diff, projectPointToSegment, span, wallsOf, length, resolveBlockingSegments } from "../barriers/geometry"
import { sweepToken, spatialIndex } from "../barriers/collision"
import { gridToWorld, type Point } from "../maps/geometry"
import type { Draft, Content } from "./schema"

const cross = ({ a, b }: Segment, p: Point) => {
    const u = diff(b, a),
        v = diff(p, a)
    return u.x * v.y - u.y * v.x
}
function interior(p: Point, s: Segment) {
    const q = projectPointToSegment(p, s)
    return q.t > 0 && q.t < 1 && q.distance < 1e-6
}
export function intersects(s: Segment, t: Segment) {
    if (
        Math.max(s.a.x, s.b.x) < Math.min(t.a.x, t.b.x) ||
        Math.max(t.a.x, t.b.x) < Math.min(s.a.x, s.b.x) ||
        Math.max(s.a.y, s.b.y) < Math.min(t.a.y, t.b.y) ||
        Math.max(t.a.y, t.b.y) < Math.min(s.a.y, s.b.y)
    )
        return false
    return (
        (cross(s, t.a) * cross(s, t.b) < 0 && cross(t, s.a) * cross(t, s.b) < 0) ||
        interior(t.a, s) ||
        interior(t.b, s) ||
        interior(s.a, t) ||
        interior(s.b, t)
    )
}
export function validate(d: Draft, c: Content) {
    const g = c.graph,
        inside = (p: Point) => p.x >= 0 && p.y >= 0 && p.x <= d.width && p.y <= d.height
    if (
        !graph.safeParse(g).success ||
        !validateBarrierGraph(g) ||
        JSON.stringify(g).length > 990000 ||
        !g.vertices.every(inside) ||
        !c.lights.every(inside)
    )
        return "Confira os limites, conexões e vãos do mapa."
    const lines = [...wallsOf(g).values()]
    for (let i = 0; i < lines.length; i++)
        for (let j = 0; j < i; j++) if (intersects(lines[i], lines[j])) return "Divida as paredes nos cruzamentos e remova sobreposições."
    if (c.plan && (narrowDoors(g, d.grid.size).length || !reachable(d, g, c.plan)))
        return "Há ambientes sem passagem livre de uma célula até a entrada."
}
function reachable(d: Draft, g: Graph, { rooms, openings }: NonNullable<Content["plan"]>) {
    const size = d.grid.size,
        { columns, rows } = d.settings
    const segments = resolveBlockingSegments({ ...g, doors: g.doors.map((o) => ({ ...o, open: true, locked: false })) })
    const floor = new Set<number>()
    for (const room of rooms)
        for (let y = room.y; y < room.y + room.h; y++) for (let x = room.x; x < room.x + room.w; x++) floor.add(y * 256 + x)
    const index = spatialIndex(segments),
        seen = new Set<number>(),
        body = { rotation: 0, circle: true, size: { width: 1, height: 1 }, position: { x: 0, y: 0 } }
    const point = (x: number, y: number) => gridToWorld(d.grid, { x: x + 0.5, y: y + 0.5 })
    const visit = (p: Point, x: number, y: number) => {
        const k = y * 256 + x
        if (x < 0 || x >= columns || y < 0 || y >= rows || !floor.has(k) || seen.has(k)) return
        const q = point(x, y)
        if (!sweepToken(body, p, q, size, index)) {
            seen.add(k)
            return
        }
        // Um vão corrigido pela arte pode ficar entre duas linhas de centros de células.
        for (const sign of [-0.5, 0.5]) {
            const dx = (q.y - p.y) * sign,
                dy = (p.x - q.x) * sign
            const a = { x: p.x + dx, y: p.y + dy },
                b = { x: q.x + dx, y: q.y + dy }
            if (!sweepToken(body, p, a, size, index) && !sweepToken(body, a, b, size, index) && !sweepToken(body, b, q, size, index)) {
                seen.add(k)
                break
            }
        }
    }
    const center = ({ x, y, w, h }: (typeof rooms)[number]) => (y + Math.floor(h / 2)) * 256 + x + Math.floor(w / 2)
    seen.add(center(rooms[0]))
    for (const k of seen) {
        const x = k % 256,
            y = Math.floor(k / 256),
            p = point(x, y)
        visit(p, x + 1, y)
        visit(p, x - 1, y)
        visit(p, x, y + 1)
        visit(p, x, y - 1)
    }
    if (!rooms.every((r) => seen.has(center(r)))) return false
    // A correção manual não pode fechar uma entrada declarada, mesmo havendo outra saída.
    return openings
        .filter((o) => o.kind === "entry")
        .every((o) => {
            for (let i = 0; i < o.width; i++) {
                const x = o.x + (o.axis === "x" ? i : 0),
                    y = o.y + (o.axis === "y" ? i : 0)
                const u = x - +(o.axis === "y"),
                    v = y - +(o.axis === "x")
                if ((seen.has(y * 256 + x) || seen.has(v * 256 + u)) && !sweepToken(body, point(x, y), point(u, v), size, index))
                    return true
            }
            return false
        })
}
export function narrowDoors(g: Graph, size: number) {
    const walls = wallsOf(g)
    return g.doors.filter((d) => {
        const s = span(walls.get(d.wall)!, d)
        return length(diff(s.b, s.a)) < size - 1e-6
    })
}
