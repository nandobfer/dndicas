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
    const { x, y } = origin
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
    const start = direction * rad,
        half = (angle * rad) / 2,
        cos = Math.cos(start),
        sin = Math.sin(start),
        limit = Math.cos(half)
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
    // Com `step` > 1, só os pixels inteiros da grade (`sample`) são visitados, com o índice reduzido:
    // o resultado em cada ponto é idêntico ao da resolução total.
    function raster(
        left: number,
        top: number,
        width: number,
        height: number,
        visit: (i: number, r2: number) => void,
        step = 1,
    ) {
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
            oy = y - top - 0.5,
            columns = Math.ceil(width / step),
            offset = step >> 1,
            first = Math.max(0, Math.ceil(oy - radius)),
            last = Math.min(height - 1, oy + radius)
        for (let row = 0; row < Math.ceil(height / step); row++) {
            const j = sample(row, step, height)
            if (j < first || j > last) continue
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
            for (let column = Math.max(0, Math.ceil((lo - offset) / step)); column < columns; column++) {
                const i = sample(column, step, width)
                if (i > hi) break
                if (mask[i]) {
                    const dx = i - ox,
                        r2 = dx * dx + dy * dy
                    if (angle < 360 && dx * cos + dy * sin < limit * Math.sqrt(r2) - eps) continue
                    if (collinear.length && r2) {
                        const r = Math.sqrt(r2)
                        if (collinear.some((w) => ray(origin, dx / r, dy / r, w) < r - eps)) continue
                    }
                    visit(row * columns + column, r2)
                }
            }
        }
    }
    // Função, e não campo: fica fora do JSON da chave de escopo.
    const segments = () => walls,
        index = () => tree
    return { origin, radius, distance, polygon, raster, direction, angle, segments, index }
}
/** Folga, em pixels, para nenhum arredondamento de `ray` cair do lado errado. */
const slack = 0.01
/**
 * O campo alcança o recorte inteiro, até `reach`, sem parede no caminho. Só afirma o que é certo: `false` pede a conferência ponto a ponto.
 * Vale porque a origem e os cantos formam um polígono convexo, e todo raio até o recorte passa dentro dele.
 * Desce pelo índice só onde uma parede pode cruzar esse polígono: o resto da cena não custa nada. Para a cada galho ou parede, para quem
 * chama poder continuar no quadro seguinte.
 */
export function* spans(f: Pick<ReturnType<typeof field>, "origin" | "direction" | "angle" | "index">, [left, top, width, height]: readonly [number, number, number, number], reach: number): Generator<undefined, boolean> {
    yield
    const { origin: o } = f,
        corners = [left, left + width].flatMap((x) => [top, top + height].map((y): Point => ({ x, y }))),
        cos = Math.cos(f.direction * rad),
        sin = Math.sin(f.direction * rad),
        limit = Math.cos((f.angle * rad) / 2)
    // Um cone de mais de meia volta não é convexo.
    if (f.angle > 180 && f.angle < 360) return false
    for (const { x, y } of corners) {
        const dx = x - o.x,
            dy = y - o.y,
            r = Math.hypot(dx, dy)
        if (r > reach - slack || (f.angle < 360 && dx * cos + dy * sin < limit * r + slack)) return false
    }
    const hull = [o, ...corners],
        /** Direção unitária e a faixa que o polígono ocupa nela. */
        axisOf = (x: number, y: number) => {
            const size = Math.hypot(x, y)
            if (!size) return []
            const all = hull.map((p) => (p.x * x + p.y * y) / size)
            return [{ x: x / size, y: y / size, low: Math.min(...all) - slack, high: Math.max(...all) + slack }]
        },
        axes = [...axisOf(1, 0), ...axisOf(0, 1), ...corners.flatMap((c) => axisOf(o.y - c.y, c.x - o.x))],
        apart = (a: Point, b: Point, { x, y, low, high }: (typeof axes)[number]) => {
            const from = a.x * x + a.y * y,
                to = b.x * x + b.y * y
            return Math.min(from, to) > high || Math.max(from, to) < low
        },
        outside = (n: ReturnType<typeof f.index>) =>
            axes.some(
                ({ x, y, low, high }) =>
                    x * (x > 0 ? n.left : n.right) + y * (y > 0 ? n.top : n.bottom) > high ||
                    x * (x > 0 ? n.right : n.left) + y * (y > 0 ? n.bottom : n.top) < low,
            )
    const pending = [f.index()]
    for (let node = pending.pop(); node; node = pending.pop()) {
        yield
        // Sem paredes, os limites do índice são infinitos e não servem de conta.
        if ("items" in node ? !node.items.length || outside(node) : outside(node)) continue
        if ("children" in node) {
            pending.push(...node.children)
            continue
        }
        for (const { a, b } of node.items) {
            if (!axes.some((axis) => apart(a, b, axis)) && !axisOf(a.y - b.y, b.x - a.x).some((axis) => apart(a, b, axis))) return false
            yield
        }
    }
    return true
}
/** Pixel inteiro amostrado pela posição reduzida `index` (o último fica dentro do recorte). */
export function sample(index: number, step: number, size: number) {
    return Math.min(index * step + (step >> 1), size - 1)
}
