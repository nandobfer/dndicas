import type { Dimensions, Grid } from "./schema"
export type Point = { x: number; y: number }
export type Camera = Point & { zoom: number }
export const add = (a: Point, b: Point, k = 1) => ({
    x: a.x + b.x * k,
    y: a.y + b.y * k,
})
export const worldToScreen = (c: Camera, p: Point) => add(c, p, c.zoom)
export const screenToWorld = (c: Camera, p: Point) => ({
    x: (p.x - c.x) / c.zoom,
    y: (p.y - c.y) / c.zoom,
})
export type RectLike = {
    left: number
    top: number
    width: number
    height: number
}
export type ProjectionInput = {
    rect: RectLike
    css: Dimensions
    resolution?: Dimensions
}
/** Projetor único para eventos do navegador, viewport CSS, resolução interna e mundo. */
export function createProjector(input: ProjectionInput, camera: Camera) {
    const rect = input.rect,
        sx = input.css.width / Math.max(1e-9, rect.width),
        sy = input.css.height / Math.max(1e-9, rect.height),
        rx = input.resolution ? input.resolution.width / Math.max(1e-9, input.css.width) : 1,
        ry = input.resolution ? input.resolution.height / Math.max(1e-9, input.css.height) : 1
    const toView = (client: Point) => ({
        x: (client.x - rect.left) * sx,
        y: (client.y - rect.top) * sy,
    })
    const viewToInternal = (view: Point) => ({ x: view.x * rx, y: view.y * ry })
    return {
        toView,
        toInternal(client: Point) {
            return viewToInternal(toView(client))
        },
        toWorld(client: Point) {
            return screenToWorld(camera, toView(client))
        },
        toScreen(world: Point) {
            return worldToScreen(camera, world)
        },
        toClient(world: Point) {
            const view = worldToScreen(camera, world)
            return { x: view.x / sx + rect.left, y: view.y / sy + rect.top }
        },
        toInternalWorld(world: Point) {
            return viewToInternal(worldToScreen(camera, world))
        },
    }
}
/** Mantém o zoom individual e coloca o ponto no centro exato do viewport. */
export function centerCamera(c: Camera, p: Point, view: Dimensions): Camera {
    return {
        zoom: c.zoom,
        x: view.width / 2 - p.x * c.zoom,
        y: view.height / 2 - p.y * c.zoom,
    }
}
export function zoomAtPoint(c: Camera, p: Point, value: number) {
    const zoom = Math.max(0.001, Math.min(64, value))
    return { ...add(p, screenToWorld(c, p), -zoom), zoom }
}
export function fitToViewport(view: Dimensions, map: Dimensions) {
    const zoom = 0.91 * Math.min(view.width / map.width, view.height / map.height)
    return {
        zoom,
        x: (view.width - map.width * zoom) / 2,
        y: (view.height - map.height * zoom) / 2,
    }
}
/** Preenche a área toda mantendo a proporção: o que sobra do mapa fica fora da vista. */
export function coverViewport(view: Dimensions, map: Dimensions): Camera {
    const zoom = Math.max(view.width / map.width, view.height / map.height)
    return centerCamera({ zoom, x: 0, y: 0 }, { x: map.width / 2, y: map.height / 2 }, view)
}
export function rotate({ x, y }: Point, deg: number) {
    const t = (deg * Math.PI) / 180
    return {
        x: x * Math.cos(t) - y * Math.sin(t),
        y: y * Math.cos(t) + x * Math.sin(t),
    }
}
export const gridToWorld = (g: Grid, p: Point) => add(g, rotate(p, g.rotation), g.size)
export function worldToGrid(g: Grid, p: Point) {
    const q = rotate(add(p, g, -1), -g.rotation)
    return { x: q.x / g.size, y: q.y / g.size }
}
const cell = (n: number) => Math.floor(Math.abs(n - Math.round(n)) < Number.EPSILON * 16 * Math.max(1, Math.abs(n)) ? Math.round(n) : n)
export function cellAtPoint(g: Grid, p: Point) {
    const q = worldToGrid(g, p)
    return { x: cell(q.x), y: cell(q.y) }
}
export function snapToGrid(g: Grid, p: Point, shift = false) {
    return !g.enabled || !g.snap || shift ? p : gridToWorld(g, add(cellAtPoint(g, p), { x: 0.5, y: 0.5 }))
}
export function distanceInGrid(g: Grid, a: Point, b: Point, priorDiagonals = 0) {
    const { x, y } = worldToGrid(g, add(g, add(a, b, -1)))
    const d = Math.min(Math.abs(x), Math.abs(y))
    return (
        g.distance *
        (!g.enabled || g.diagonal === "euclidean"
            ? Math.hypot(x, y)
            : Math.max(Math.abs(x), Math.abs(y)) +
              (g.diagonal === "alternating" ? Math.floor((d + priorDiagonals + 1e-10) / 2) - Math.floor((priorDiagonals + 1e-10) / 2) : 0))
    )
}
export type Handle = {
    at: Point
    kind: "origin" | "rotate" | "x" | "y"
    count: number
}
export function handles(g: Grid, m: Dimensions, c: Camera) {
    const list: Handle[] = [{ at: worldToScreen(c, g), kind: "origin", count: 0 }]
    for (const kind of ["x", "y"] as const) {
        const axis = rotate({ x: +(kind === "x"), y: +(kind === "y") }, g.rotation)
        // A projeção mantém o trilho disponível mesmo se a régua sair pela margem
        // superior ou esquerda após uma pequena rotação.
        const end = (axis.x > 0 ? m.width - g.x : -g.x) * axis.x + (axis.y > 0 ? m.height - g.y : -g.y) * axis.y
        for (const count of new Set([4, Math.floor(end / g.size)])) {
            if (count > 0)
                list.push({
                    kind,
                    count,
                    at: worldToScreen(c, add(g, axis, count * g.size)),
                })
        }
    }
    list.push({
        kind: "rotate",
        count: 0,
        at: add(list[0].at, rotate({ x: 1, y: 1 }, g.rotation), 42),
    })
    return list
}
export const hitTest = (list: Handle[], p: Point) => list.find((h) => Math.hypot(p.x - h.at.x, p.y - h.at.y) <= 11)
export function calibrateFromAnchors(g: Grid, h: Handle, delta: Point, c: Camera): Grid {
    const d = { x: delta.x / c.zoom, y: delta.y / c.zoom }
    if (h.kind === "origin") return { ...g, ...add(g, d) }
    if (h.kind === "rotate") {
        const q = add(add(h.at, worldToScreen(c, g), -1), delta)
        return { ...g, rotation: (Math.atan2(q.y, q.x) * 180) / Math.PI - 45 }
    }
    const size = g.size + rotate(d, -g.rotation)[h.kind] / h.count
    return Number.isFinite(size) && size >= 0.01 && size <= 100000 ? { ...g, size } : g
}
