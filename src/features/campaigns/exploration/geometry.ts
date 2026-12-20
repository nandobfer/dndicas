import type { FogShape } from "./schema"
import { emptyMask, mark, size, type Masks } from "./mask"

// Intervalos horizontais permitem preencher polígonos sem examinar cada aresta por pixel.
export function rasterShape(shape: FogShape, width: number, height: number) {
    const masks: Masks = new Map(),
        p = shape.points
    function span(y: number, left: number, right: number) {
        if (y < 0 || y >= height) return
        const end = Math.min(width, Math.ceil(right - 0.5))
        for (let x = Math.max(0, Math.ceil(left - 0.5)); x < end;) {
            const origin = x - (x % size),
                key = `${origin}:${y - (y % size)}`
            let bits = masks.get(key)
            if (!bits) masks.set(key, (bits = emptyMask()))
            const stop = Math.min(end, origin + size)
            for (; x < stop; x++) mark(bits, (y % size) * size + x - origin)
        }
    }
    if (shape.kind === "brush") {
        const r = shape.radius
        for (const [i, b] of p.entries()) {
            const a = p[i - 1] ?? b,
                dx = b.x - a.x,
                dy = b.y - a.y,
                len = Math.hypot(dx, dy)
            for (let y = Math.floor(Math.min(a.y, b.y) - r); y < Math.max(a.y, b.y) + r; y++) {
                const line = y + 0.5,
                    ends: number[] = []
                for (const c of [a, b]) {
                    const d = Math.sqrt(r * r - (line - c.y) ** 2)
                    if (Number.isFinite(d)) ends.push(c.x - d, c.x + d)
                }
                if (dy)
                    for (const k of [-r / len, r / len]) {
                        const t = (line - a.y - dx * k) / dy
                        if (t >= 0 && t <= 1) ends.push(a.x - dy * k + t * dx)
                    }
                if (ends.length) span(y, Math.min(...ends), Math.max(...ends))
            }
        }
    } else {
        const [a, b] = p,
            vertices = shape.kind === "rect" ? [a, { x: a.x, y: b.y }, b, { x: b.x, y: a.y }] : p
        for (let y = 0; y < height; y++) {
            const xs: number[] = [],
                line = y + 0.5
            for (const [i, v] of vertices.entries()) {
                const u = vertices.at(i - 1)!
                if (u.y > line !== v.y > line) xs.push(u.x + ((line - u.y) * (v.x - u.x)) / (v.y - u.y))
            }
            xs.sort((a, b) => a - b)
            for (let i = 0; i < xs.length; i += 2) span(y, xs[i], xs[i + 1])
        }
    }
    return masks
}
