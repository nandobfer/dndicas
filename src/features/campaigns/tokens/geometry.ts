import { add, rotate, worldToGrid, gridToWorld, type Point } from "../maps/geometry"
import type { Grid } from "../maps/schema"
import { layers, type Shape } from "./schema"
export function resolveTokenOrder(a: Shape, b: Shape) {
    return layers.indexOf(a.layer) - layers.indexOf(b.layer) || a.order - b.order || a.id.localeCompare(b.id)
}
export function tokenBounds(t: Shape, s: number) {
    const a = rotate({ x: (t.size.width * s) / 2, y: 0 }, t.rotation),
        b = rotate({ x: 0, y: (t.size.height * s) / 2 }, t.rotation)
    const d = { x: Math.abs(a.x) + Math.abs(b.x), y: Math.abs(a.y) + Math.abs(b.y) }
    return { min: add(t.position, d, -1), max: add(t.position, d) }
}
export function hitTestToken<T extends Shape>(items: T[], p: Point, s: number) {
    return [...items]
        .sort(resolveTokenOrder)
        .reverse()
        .find((t) => {
            const q = rotate(add(p, t.position, -1), -t.rotation),
                x = (2 * q.x) / (s * t.size.width),
                y = (2 * q.y) / (s * t.size.height)
            return t.circle ? x * x + y * y <= 1 : Math.max(Math.abs(x), Math.abs(y)) <= 1
        })
}
export function tokensInSelection<T extends Shape>(items: T[], a: Point, b: Point, s: number) {
    return items.filter((t) => {
        const { min, max } = tokenBounds(t, s)
        return max.x >= Math.min(a.x, b.x) && min.x <= Math.max(a.x, b.x) && max.y >= Math.min(a.y, b.y) && min.y <= Math.max(a.y, b.y)
    })
}
export function snapTokenPosition(g: Grid, p: Point, size: Shape["size"], free: boolean) {
    if (free || !g.enabled || !g.snap) return p
    const q = worldToGrid(g, p),
        axis = (v: number, n: number) => (Number.isInteger(n) && n % 2 === 0 ? Math.round(v + 1e-10) : Math.floor(v + 1e-10) + 0.5)
    return gridToWorld(g, { x: axis(q.x, size.width), y: axis(q.y, size.height) })
}
export function sameDrop(t: Shape, grid: Grid, destination: Point, free: boolean) {
    const origin = snapTokenPosition(grid, t.position, t.size, free)
    return Math.hypot(origin.x - destination.x, origin.y - destination.y) < 1e-7
}
export function translateTokenGroup<T extends Shape>(items: T[], g: Grid, p: Point, free: boolean) {
    if (!items.length) return []
    const delta = add(snapTokenPosition(g, p, items[0].size, free), items[0].position, -1)
    return items.map((t) => ({ ...t, position: add(t.position, delta) }))
}
export const rotateToken = (t: Shape, p: Point) => (450 + (Math.atan2(p.y - t.position.y, p.x - t.position.x) * 180) / Math.PI) % 360
export function resizeHandle(t: Shape, s: number) {
    return add(t.position, rotate({ x: (t.size.width * s) / 2, y: (t.size.height * s) / 2 }, t.rotation))
}
export function resizeToken(t: Shape, p: Point, s: number, start = resizeHandle(t, s)) {
    const delta = rotate(add(p, start, -1), -t.rotation)
    const side = (v: number, d: number) => Math.max(0.1, Math.min(100, v + Math.round((d * 20) / s) / 10))
    const width = side(t.size.width, delta.x)
    return { width, height: t.circle ? side(t.size.height, delta.x) : side(t.size.height, delta.y) }
}
export function framedImage(w: number, h: number, image: Shape["size"], circle: boolean, frame: Shape["framing"]) {
    const k = (circle ? Math.max : Math.min)(w / image.width, h / image.height) * frame.scale
    return { width: image.width * k, height: image.height * k, x: frame.offsetX * w, y: frame.offsetY * h }
}
export function normalizeFraming(f: Shape["framing"]) {
    const limit = (f.scale - 1) / 2,
        clamp = (n: number) => Math.min(limit, Math.max(-limit, n))
    return { scale: f.scale, offsetX: clamp(f.offsetX), offsetY: clamp(f.offsetY) }
}
