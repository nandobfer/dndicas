import type { Point } from "../maps/geometry"
import type { Segment } from "../barriers/schema"
import { overlaps, spatialIndex } from "../barriers/collision"
const eps = 1e-8,
    rad = Math.PI / 180
export function ray(o: Point, dx: number, dy: number, { a, b }: Segment) {
    const x = a.x - o.x,
        y = a.y - o.y,
        u = b.x - a.x,
        v = b.y - a.y,
        d = dx * v - dy * u
    if (Math.abs(d) < eps) {
        if (Math.abs(x * dy - y * dx) > eps) return Infinity
        const lo = x * dx + y * dy,
            hi = lo + u * dx + v * dy
        return Math.max(lo, hi) < 0 ? Infinity : Math.max(0, Math.min(lo, hi))
    }
    const t = (x * v - y * u) / d,
        s = (x * dy - y * dx) / d
    return t >= -eps && s >= -eps && s <= 1 + eps ? Math.max(0, t) : Infinity
}
export function field(origin: Point, radius: number, direction: number, angle: number, tree: ReturnType<typeof spatialIndex>) {
    const { x, y } = origin,
        start = direction * rad,
        half = (angle * rad) / 2,
        cos = Math.cos(start),
        sin = Math.sin(start),
        limit = Math.cos(half)
    const walls: Segment[] = []
    overlaps(tree, { left: x - radius, right: x + radius, top: y - radius, bottom: y + radius }, (s) => {
        if (
            Math.max(s.a.x, s.b.x) >= x - radius &&
            Math.min(s.a.x, s.b.x) <= x + radius &&
            Math.max(s.a.y, s.b.y) >= y - radius &&
            Math.min(s.a.y, s.b.y) <= y + radius
        )
            walls.push(s)
        return false
    })
    function distance(p: Point) {
        const dx = p.x - x,
            dy = p.y - y,
            r = Math.sqrt(dx * dx + dy * dy)
        if (r > radius + eps || dx * cos + dy * sin < limit * r - eps) return Infinity
        if (!r) return 0
        for (const wall of walls) if (ray(origin, dx / r, dy / r, wall) < r - eps) return Infinity
        return r
    }
    function polygon() {
        const n = Math.ceil(angle / 2),
            angles = Array.from({ length: n + 1 }, (_, i) => -half + (2 * half * i) / n)
        for (const w of walls)
            for (const p of [w.a, w.b]) {
                const a = Math.atan2(p.y - y, p.x - x) - start,
                    b = Math.atan2(Math.sin(a), Math.cos(a))
                for (const d of [b - 1e-7, b, b + 1e-7]) if (Math.abs(d) <= half) angles.push(d)
            }
        return [
            origin,
            ...angles
                .sort((a, b) => a - b)
                .map((a) => {
                    const dx = Math.cos(start + a),
                        dy = Math.sin(start + a)
                    let r = radius
                    for (const w of walls) r = Math.min(r, ray(origin, dx, dy, w))
                    return { x: x + r * dx, y: y + r * dy }
                }),
        ]
    }
    // O cone de sombra é a interseção dos semiplanos dos dois raios e do lado oposto da parede.
    // Cada linha horizontal corta essa região convexa em no máximo um intervalo.
    function raster(left: number, top: number, width: number, height: number, visit: (i: number, r2: number) => void) {
        const planes = walls.map(({ a, b }) => {
            const u = a.x - x,
                v = a.y - y,
                q = b.x - x,
                w = b.y - y,
                cross = u * w - v * q,
                sign = Math.sign(cross)
            if (Math.abs(cross) < eps) return null
            return [
                [-v * sign, u * sign, 0],
                [w * sign, -q * sign, 0],
                [(w - v) * sign, (u - q) * sign, Math.abs(cross)],
            ]
        })
        const collinear = walls.filter((_, i) => !planes[i]),
            mask = new Uint8Array(width),
            ox = x - left - 0.5,
            oy = y - top - 0.5
        for (let j = Math.max(0, Math.ceil(oy - radius)); j <= Math.min(height - 1, oy + radius); j++) {
            const dy = j - oy,
                span = Math.sqrt(Math.max(0, radius * radius - dy * dy)),
                lo = Math.max(0, Math.ceil(ox - span)),
                hi = Math.min(width - 1, Math.floor(ox + span))
            if (lo > hi) continue
            mask.fill(1, lo, hi + 1)
            for (const edges of planes) {
                if (!edges) continue
                let min = lo,
                    max = hi
                for (const [a, b, c] of edges) {
                    const d = c - b * dy - eps
                    if (a > 0) min = Math.max(min, Math.ceil(ox + d / a))
                    else if (a < 0) max = Math.min(max, Math.floor(ox + d / a))
                    else if (d > 0) {
                        max = -1
                        break
                    }
                    if (min > max) break
                }
                if (min <= max) mask.fill(0, min, max + 1)
            }
            for (let i = lo; i <= hi; i++)
                if (mask[i]) {
                    const dx = i - ox,
                        r2 = dx * dx + dy * dy
                    if (angle < 360 && dx * cos + dy * sin < limit * Math.sqrt(r2) - eps) continue
                    if (collinear.length && r2) {
                        const r = Math.sqrt(r2)
                        if (collinear.some((w) => ray(origin, dx / r, dy / r, w) < r - eps)) continue
                    }
                    visit(j * width + i, r2)
                }
        }
    }
    // Só segmentos entre a origem e o retângulo podem afetar os raios deste recorte.
    function blockers(left: number, top: number, size: number) {
        return walls.filter(
            ({ a, b }) =>
                Math.max(a.x, b.x) >= Math.min(x, left) &&
                Math.min(a.x, b.x) <= Math.max(x, left + size) &&
                Math.max(a.y, b.y) >= Math.min(y, top) &&
                Math.min(a.y, b.y) <= Math.max(y, top + size),
        )
    }
    return { origin, radius, distance, polygon, raster, direction, angle, blockers }
}
