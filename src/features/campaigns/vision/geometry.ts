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
 * Desce pelo índice só onde uma parede pode cruzar esse polígono: o resto da cena não custa nada. Para a cada nó, para quem chama poder
 * continuar no quadro seguinte; a fonte que não alcança o recorte é descartada antes, sem gastar uma parada. Roda centenas de vezes por quadro: conta com números soltos, sem criar listas.
 */
export function* spans(f: Pick<ReturnType<typeof field>, "origin" | "direction" | "angle" | "index">, [left, top, width, height]: readonly [number, number, number, number], reach: number): Generator<undefined, boolean> {
    // Um cone de mais de meia volta não é convexo.
    if (f.angle > 180 && f.angle < 360) return false
    const { x: ox, y: oy } = f.origin,
        // O recorte visto da origem.
        x0 = left - ox,
        y0 = top - oy,
        x1 = x0 + width,
        y1 = y0 + height,
        cone = f.angle < 360,
        cos = cone ? Math.cos(f.direction * rad) : 0,
        sin = cone ? Math.sin(f.direction * rad) : 0,
        limit = cone ? Math.cos((f.angle * rad) / 2) : 0
    /** Os dois cantos que limitam o recorte para quem olha da origem. */
    let ax = x0,
        ay = y0,
        bx = x0,
        by = y0
    for (let i = 0; i < 4; i++) {
        const x = i & 1 ? x1 : x0,
            y = i & 2 ? y1 : y0,
            r = Math.sqrt(x * x + y * y)
        if (r > reach - slack || (cone && x * cos + y * sin < limit * r + slack)) return false
        if (ax * y - ay * x < 0) {
            ax = x
            ay = y
        }
        if (bx * y - by * x > 0) {
            bx = x
            by = y
        }
    }
    const inside = x0 <= 0 && x1 >= 0 && y0 <= 0 && y1 >= 0,
        aside = -slack * Math.sqrt(ax * ax + ay * ay),
        bside = slack * Math.sqrt(bx * bx + by * by),
        west = Math.min(0, x0) - slack,
        east = Math.max(0, x1) + slack,
        north = Math.min(0, y0) - slack,
        south = Math.max(0, y1) + slack
    /** O retângulo fica todo de um lado do polígono. */
    const outside = (l: number, t: number, r: number, b: number) =>
        l > east ||
        r < west ||
        t > south ||
        b < north ||
        (!inside &&
            (ax * (ax > 0 ? b : t) - ay * (ay > 0 ? l : r) < aside || bx * (bx > 0 ? t : b) - by * (by > 0 ? r : l) > bside))
    /** A parede não toca o polígono. */
    const clear = (px: number, py: number, qx: number, qy: number) => {
        if (Math.min(px, qx) > east || Math.max(px, qx) < west || Math.min(py, qy) > south || Math.max(py, qy) < north) return true
        if (!inside && ((ax * py - ay * px < aside && ax * qy - ay * qx < aside) || (bx * py - by * px > bside && bx * qy - by * qx > bside))) return true
        // O polígono inteiro de um lado da reta da parede.
        const dx = qx - px,
            dy = qy - py,
            gap = slack * Math.sqrt(dx * dx + dy * dy),
            at = dx * py - dy * px
        if (!gap) return false
        const near = dx * (dx > 0 ? y0 : y1) - dy * (dy > 0 ? x1 : x0),
            wide = dx * (dx > 0 ? y1 : y0) - dy * (dy > 0 ? x0 : x1)
        return Math.min(0, near) > at + gap || Math.max(0, wide) < at - gap
    }
    const pending = [f.index()]
    for (let node = pending.pop(); node; node = pending.pop()) {
        yield
        // Sem paredes, os limites do índice são infinitos e não servem de conta.
        if ("items" in node && !node.items.length) continue
        if (outside(node.left - ox, node.top - oy, node.right - ox, node.bottom - oy)) continue
        if ("children" in node) for (const child of node.children) pending.push(child)
        else for (const { a, b } of node.items) if (!clear(a.x - ox, a.y - oy, b.x - ox, b.y - oy)) return false
    }
    return true
}
/** Pixel inteiro amostrado pela posição reduzida `index` (o último fica dentro do recorte). */
export function sample(index: number, step: number, size: number) {
    return Math.min(index * step + (step >> 1), size - 1)
}
