import { add, rotate, type Point } from "../maps/geometry"
import type { Shape } from "../tokens/schema"
import { diff, dot, length, projectPointToSegment } from "./geometry"
import type { Segment } from "./schema"

const zero = { x: 0, y: 0 },
    epsilon = 1e-8
type Body = Pick<Shape, "position" | "rotation" | "circle" | "size">
type Bounds = { left: number; right: number; top: number; bottom: number }
type Node = Bounds & ({ items: Segment[] } | { children: Node[] })
export function spatialIndex(segments: Segment[]): Node {
    const left = Math.min(...segments.map((s) => Math.min(s.a.x, s.b.x))),
        right = Math.max(...segments.map((s) => Math.max(s.a.x, s.b.x))),
        top = Math.min(...segments.map((s) => Math.min(s.a.y, s.b.y))),
        bottom = Math.max(...segments.map((s) => Math.max(s.a.y, s.b.y)))
    const bounds = { left, right, top, bottom }
    if (segments.length <= 12) return { ...bounds, items: segments }
    const axis = right - left >= bottom - top ? "x" : "y",
        sorted = [...segments].sort((a, b) => a.a[axis] + a.b[axis] - b.a[axis] - b.b[axis]),
        mid = sorted.length >> 1
    return { ...bounds, children: [spatialIndex(sorted.slice(0, mid)), spatialIndex(sorted.slice(mid))] }
}
export function overlaps(node: Node, b: Bounds, hit: (s: Segment) => boolean): boolean {
    if (node.left > b.right || node.right < b.left || node.top > b.bottom || node.bottom < b.top) return false
    return "items" in node ? node.items.some(hit) : node.children.some((child) => overlaps(child, b, hit))
}
// No espaço local do token, a elipse vira o círculo unitário. Testamos a faixa
// do segmento e os dois discos das extremidades, inclusive em passos longos.
function circleHit(s: Segment, v: Point) {
    const q = projectPointToSegment(zero, s)
    if (q.distance < 1 - epsilon) return dot(q.point, v) > 0 || projectPointToSegment(v, s).distance <= q.distance
    const speed = dot(v, v)
    for (const p of [s.a, s.b]) {
        const t = Math.max(0, Math.min(1, dot(p, v) / speed))
        if (length(add(p, v, -t)) < 1 - epsilon) return true
    }
    const edge = diff(s.b, s.a),
        normal = { x: -edge.y, y: edge.x },
        den = dot(normal, v)
    if (den === 0) return false
    const t = Math.max(0, Math.min(1, dot(normal, s.a) / den))
    return projectPointToSegment(add(zero, v, t), s).distance < 1 - epsilon
}
// SAT contínuo: intervalo de tempo comum nos dois eixos e na normal da parede.
function boxHit(s: Segment, v: Point) {
    const edge = diff(s.b, s.a)
    let first = -Infinity,
        last = Infinity,
        escape = false,
        depth = Infinity
    for (const axis of [
        { x: 1, y: 0 },
        { x: 0, y: 1 },
        { x: -edge.y, y: edge.x },
    ]) {
        const r = Math.abs(axis.x) + Math.abs(axis.y)
        if (!r) continue
        const a = dot(axis, s.a) / r,
            b = dot(axis, s.b) / r,
            speed = dot(axis, v) / r,
            lo = Math.min(a, b) - 1 + epsilon,
            hi = Math.max(a, b) + 1 - epsilon
        if (!speed) {
            if (lo >= 0 || hi <= 0) return false
        } else {
            first = Math.max(first, Math.min(lo / speed, hi / speed))
            last = Math.min(last, Math.max(lo / speed, hi / speed))
        }
        if (Math.min(-lo, hi) < depth) {
            depth = Math.min(-lo, hi)
            escape = hi <= -lo ? speed > 0 : speed < 0
        }
    }
    return first < 0 && last > 0 ? !escape : Math.max(first, 0) < Math.min(last, 1)
}
export function sweepToken(token: Body, from: Point, to: Point, size: number, segments: Segment[] | Node) {
    const { width, height } = token.size,
        r = (size * Math.hypot(width, height)) / 2
    const local = (p: Point) => {
        const q = rotate(diff(p, from), -token.rotation)
        return { x: (2 * q.x) / (width * size), y: (2 * q.y) / (height * size) }
    }
    const v = local(to)
    if (!length(v)) return false
    const bounds = {
        left: Math.min(from.x, to.x) - r,
        right: Math.max(from.x, to.x) + r,
        top: Math.min(from.y, to.y) - r,
        bottom: Math.max(from.y, to.y) + r,
    }
    const hit = ({ a, b }: Segment) => (token.circle ? circleHit : boxHit)({ a: local(a), b: local(b) }, v)
    return Array.isArray(segments) ? segments.some(hit) : overlaps(segments, bounds, hit)
}
// Deslocamentos relativos à origem oficial, compartilhados pelo grupo. `start` é o
// deslocamento já validado de onde o trecho parte (a origem, por padrão).
export function validPrefix(tokens: readonly Body[], path: readonly Point[], size: number, segments: Segment[] | Node, start: Point = zero) {
    if (Array.isArray(segments) && !segments.length) return path.length
    const index = Array.isArray(segments) ? spatialIndex(segments) : segments
    for (let i = 0; i < path.length; i++) {
        for (const token of tokens) {
            const from = add(token.position, i === 0 ? start : path[i - 1]),
                to = add(token.position, path[i])
            if (sweepToken(token, from, to, size, index)) return i
        }
    }
    return path.length
}
export function validateGroupMovement(tokens: readonly Body[], path: readonly Point[], size: number, segments: Segment[] | Node) {
    return validPrefix(tokens, path, size, segments) === path.length
}
/** Token parado em cima de uma parede. Encostar não conta. */
export function restsOnWall(token: Body, size: number, segments: Segment[] | Node) {
    const { width, height } = token.size,
        r = (size * Math.hypot(width, height)) / 2,
        { x, y } = token.position
    const local = (p: Point) => {
        const q = rotate(diff(p, token.position), -token.rotation)
        return { x: (2 * q.x) / (width * size), y: (2 * q.y) / (height * size) }
    }
    const hit = (s: Segment) => {
        const a = local(s.a),
            b = local(s.b)
        if (token.circle) return projectPointToSegment(zero, { a, b }).distance < 1 - epsilon
        const edge = diff(b, a)
        return [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -edge.y, y: edge.x }].every((axis) => {
            const reach = Math.abs(axis.x) + Math.abs(axis.y)
            return !reach || (Math.min(dot(axis, a), dot(axis, b)) < reach * (1 - epsilon) && Math.max(dot(axis, a), dot(axis, b)) > -reach * (1 - epsilon))
        })
    }
    if (Array.isArray(segments)) return segments.some(hit)
    return overlaps(segments, { left: x - r, right: x + r, top: y - r, bottom: y + r }, hit)
}
