import { add, rotate, type Point } from "../maps/geometry"
import type { Shape, View } from "../tokens/schema"
import { diff, dot, length, projectPointToSegment, resolveBlockingSegments, span, wallsOf } from "./geometry"
import type { Graph, Door, Segment, Portal } from "./schema"
// Para extremidades, a projeção do centro pode superestimar o alcance de uma elipse inclinada.
function closest(token: Shape, door: Segment, size: number) {
    const x = (token.size.width * size) / 2,
        y = (token.size.height * size) / 2
    const center = token.position,
        q = projectPointToSegment(center, door)
    if (x === y && token.circle) return { ...q, distance: Math.max(0, q.distance - x) }
    function boundary(p: Point) {
        const v = rotate(diff(p, center), -token.rotation)
        const local = (t: number) => ({ x: (v.x * x * x) / (x * x + t), y: (v.y * y * y) / (y * y + t) })
        if (!token.circle)
            return add(
                center,
                rotate({ x: Math.sign(v.x) * Math.min(x, Math.abs(v.x)), y: Math.sign(v.y) * Math.min(y, Math.abs(v.y)) }, token.rotation),
            )
        let lo = 0,
            hi = length(v) * Math.max(x, y)
        for (let i = 0; i < 55; i++) {
            const mid = (lo + hi) / 2,
                b = local(mid)
            if (Math.hypot(b.x / x, b.y / y) > 1) lo = mid
            else hi = mid
        }
        return add(center, rotate(local(hi), token.rotation))
    }
    const edge = diff(door.b, door.a)
    let lo = 0,
        hi = 1
    for (let i = 0; i < 48; i++) {
        const mid = (lo + hi) / 2,
            p = add(door.a, edge, mid)
        if (dot(diff(p, boundary(p)), edge) < 0) lo = mid
        else hi = mid
    }
    const point = add(door.a, edge, hi)
    return { point, distance: length(diff(point, boundary(point))) }
}
export function nearDoor(token: Shape, door: Segment, size: number) {
    return closest(token, door, size).distance <= size + 1e-7
}
export function doorCandidates(items: View[], enabled: boolean, door: Portal, size: number) {
    const eligible = enabled && !door.locked ? items.filter(t => t.canMove && (t.kind === "character" || t.kind === "npc")) : []
    const tokens = eligible.filter(t => nearDoor(t, door, size))
    return { tokens, distant: !door.open && eligible.length > 0 && !tokens.length }
}
export function canReachDoor(token: Shape, g: Graph, d: Door, size: number) {
    return doorReach(g, d, size)(token)
}
/**
 * Regra de alcance de uma porta preparada uma vez para vários tokens: o vão pode vir já projetado e os segmentos
 * bloqueadores só são montados quando algum token está perto, no máximo uma vez por porta.
 */
export function doorReach(g: Graph, d: Door, size: number, projected?: Segment): (token: Shape) => boolean {
    if (!g.enabled || d.secret || d.locked) return () => false
    const door = projected ?? span(wallsOf(g).get(d.wall)!, d)
    let blocking: ReturnType<typeof resolveBlockingSegments> | undefined
    return (token) => {
        const hit = closest(token, door, size)
        if (hit.distance > size + 1e-7) return false
        blocking ??= resolveBlockingSegments({ ...g, doors: g.doors.map((o) => (o.id === d.id ? { ...o, open: true } : o)) })
        return clear(token, hit.point, blocking)
    }
}
/** Nenhum segmento bloqueador entre o centro do token e o alvo. O próprio alvo pode estar sobre uma parede. */
export function clear(token: Pick<Shape, "position">, target: Point, blocking: Segment[]) {
    const p = token.position,
        v = diff(target, p),
        normal = { x: -v.y, y: v.x }
    return !blocking.some(({ a, b }) => {
        const u = diff(b, a),
            den = dot(normal, u),
            w = diff(a, p)
        if (!den) {
            if (!dot(v, v) || dot(w, normal) !== 0) return false
            const a0 = dot(w, v),
                a1 = dot(diff(b, p), v)
            return Math.max(a0, a1) > 0 && Math.min(a0, a1) < dot(v, v)
        }
        const t = (w.x * u.y - w.y * u.x) / den,
            k = -dot(w, normal) / den
        return t > 0 && t < 1 - 1e-8 && k >= 0 && k <= 1
    })
}
