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
/** Altura reservada para um painel acima ou abaixo do token. */
const ANCHOR_ROOM = 140
/**
 * Token na tela como âncora de um painel, recortado pela área do mapa. Sem espaço acima nem abaixo, com o mapa muito
 * ampliado, a âncora vira a linha do topo: o painel cobre o token em vez de sair da tela.
 */
export function anchorBox(min: Point, max: Point, area: { left: number; top: number; width: number; height: number }) {
    const x = (v: number) => area.left + Math.min(Math.max(v, 0), area.width),
        y = (v: number) => area.top + Math.min(Math.max(v, 0), area.height)
    const top = y(min.y),
        bottom = y(max.y),
        tight = top - area.top < ANCHOR_ROOM && area.top + area.height - bottom < ANCHOR_ROOM
    return { x: x(min.x), y: top, width: x(max.x) - x(min.x), height: tight ? 0 : bottom - top }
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
/** Token sob o dedo: o acerto exato vence; token menor que o alvo mínimo ganha a área que falta. */
export function touchToken<T extends Shape>(items: T[], p: Point, s: number, reach: number) {
    const exact = hitTestToken(items, p, s)
    if (exact) return exact
    const center = (t: T) => Math.hypot(t.position.x - p.x, t.position.y - p.y)
    return items
        .filter((t) => Math.max(t.size.width, t.size.height) * s < 2 * reach && center(t) <= reach)
        .sort((a, b) => center(a) - center(b))[0]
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
/** Passo da alça de rotação sem Shift. */
export const ROTATION_STEP = 15
export function rotateToken(t: Shape, p: Point, free = true) {
    const angle = (450 + (Math.atan2(p.y - t.position.y, p.x - t.position.x) * 180) / Math.PI) % 360
    return free ? angle : (Math.round(angle / ROTATION_STEP) * ROTATION_STEP) % 360
}
export function resizeHandle(t: Shape, s: number) {
    return add(t.position, rotate({ x: (t.size.width * s) / 2, y: (t.size.height * s) / 2 }, t.rotation))
}
/** Escalas da grade: ½ célula abaixo de 1 e células inteiras a partir de 1. */
export const snapTokenSide = (v: number) => (v < 0.75 ? 0.5 : Math.min(100, Math.max(1, Math.round(v))))
const freeSide = (v: number) => Math.max(0.1, Math.min(100, Math.round(v * 10) / 10))
/** Redimensiona pela alça com o canto oposto parado; com encaixe, o centro vai ao ponto de `snapTokenPosition`. */
export function resizeToken(t: Shape, p: Point, grid: Grid, start = resizeHandle(t, grid.size), free = false) {
    const s = grid.size,
        d = rotate(add(p, start, -1), -t.rotation),
        snap = !free && grid.enabled && grid.snap,
        side = snap ? snapTokenSide : freeSide
    // O redondo tem um único lado, mesmo que tenha sido gravado com medidas diferentes pelo inspetor.
    const round = t.circle ? side(Math.max(t.size.width, t.size.height) + Math.max(d.x, d.y) / s) : 0
    const size = t.circle ? { width: round, height: round } : { width: side(t.size.width + d.x / s), height: side(t.size.height + d.y / s) }
    const corner = add(t.position, rotate({ x: (t.size.width * s) / 2, y: (t.size.height * s) / 2 }, t.rotation), -1)
    const center = add(corner, rotate({ x: (size.width * s) / 2, y: (size.height * s) / 2 }, t.rotation))
    return { size, position: snapTokenPosition(grid, center, size, !snap) }
}
const sideLabel = (v: number) => (v === 0.5 ? "½" : v.toLocaleString("pt-BR", { maximumFractionDigits: 1 }))
/** Valor mostrado junto do cursor durante o gesto das alças. */
export function transformLabel(patch: { size?: Shape["size"]; rotation?: number }) {
    if (patch.size) return `${sideLabel(patch.size.width)} × ${sideLabel(patch.size.height)}`
    return `${Math.round(patch.rotation ?? 0) % 360}°`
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
