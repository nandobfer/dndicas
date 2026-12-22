import type { Dimensions, Grid } from "./schema"
import {
    add,
    cellAtPoint,
    gridToWorld,
    handles,
    screenToWorld,
    snapToGrid,
    worldToGrid,
    worldToScreen,
    type Camera,
    type Point,
} from "./geometry"
export type Tool = "select" | "move" | "align" | "snap"
export type Frame = {
    camera: Camera
    grid: Grid
    tool: Tool
    pointer: Point
    free: boolean
    selected: boolean
    view: Dimensions
    map: Dimensions
    /** Teto da resolução interna (qualidade gráfica). Não participa de nenhuma coordenada. */
    density?: number
}
// A luz do mestre (`vision`) altera só o mapa: grade, tokens e marcações ficam por cima dela.
const order = ["terrain", "vision", "objects", "tokens", "tools", "selection", "mask", "self"] as const
type Layer = (ctx: CanvasRenderingContext2D, frame: Frame) => void
export interface Renderer {
    draw: (frame: Frame) => void
    load: (image: HTMLImageElement) => void
    register: (slot: (typeof order)[number], layer: Layer) => () => void
    destroy: () => void
}
function drawGrid(ctx: CanvasRenderingContext2D, { camera: c, grid: g, view: v, map: m }: Frame) {
    if (!g.enabled || g.size * c.zoom < 3 || !g.opacity) return
    const corners = [0, v.width].flatMap((x) => [0, v.height].map((y) => worldToGrid(g, screenToWorld(c, { x, y }))))
    const low = (k: keyof Point) => Math.floor(Math.min(...corners.map((p) => p[k]))),
        high = (k: keyof Point) => Math.ceil(Math.max(...corners.map((p) => p[k])))
    const left = low("x"),
        right = high("x"),
        top = low("y"),
        bottom = high("y")
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, m.width, m.height)
    ctx.clip()
    ctx.translate(g.x, g.y)
    ctx.rotate((g.rotation * Math.PI) / 180)
    ctx.scale(g.size, g.size)
    ctx.beginPath()
    for (let x = left; x <= right; x++) {
        ctx.moveTo(x, top)
        ctx.lineTo(x, bottom)
    }
    for (let y = top; y <= bottom; y++) {
        ctx.moveTo(left, y)
        ctx.lineTo(right, y)
    }
    ctx.lineWidth = 1 / (c.zoom * g.size)
    ctx.globalAlpha = g.opacity
    ctx.strokeStyle = g.color
    ctx.stroke()
    ctx.restore()
}
function guides(ctx: CanvasRenderingContext2D, { camera: c, grid: g, tool, map, free, pointer }: Frame) {
    const to = (p: Point) => worldToScreen(c, gridToWorld(g, p))
    function line(a: Point, b: Point) {
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.stroke()
    }
    function dot(p: Point, color: string) {
        ctx.beginPath()
        ctx.arc(p.x, p.y, 8, 0, 2 * Math.PI)
        ctx.fillStyle = color
        ctx.fill()
        ctx.stroke()
    }
    ctx.lineWidth = 2
    ctx.strokeStyle = "#f8fafc"
    ctx.shadowColor = "#000"
    ctx.shadowBlur = 4
    if (tool === "snap") {
        const p = screenToWorld(c, pointer),
            cell = cellAtPoint(g, p)
        if (g.enabled) {
            ctx.beginPath()
            for (const [x, y] of [
                [0, 0],
                [1, 0],
                [1, 1],
                [0, 1],
            ]) {
                const a = to(add(cell, { x, y }))
                ctx.lineTo(a.x, a.y)
            }
            ctx.closePath()
            ctx.fillStyle = "#38bdf855"
            ctx.fill()
            ctx.stroke()
        }
        dot(worldToScreen(c, snapToGrid(g, p, free)), free ? "#fbbf24" : "#0284c7")
    }
    if (tool !== "align" || !g.enabled) return
    const list = handles(g, map, c),
        origin = list[0].at
    for (const h of list) {
        ctx.setLineDash(h.count > 4 ? [5, 5] : [])
        line(origin, h.at)
    }
    ctx.setLineDash([])
    for (let i = 1; i <= 4; i++) {
        const t = 8 / (c.zoom * g.size)
        line(to({ x: i, y: -t }), to({ x: i, y: t }))
        line(to({ y: i, x: -t }), to({ y: i, x: t }))
    }
    for (const h of list.reverse()) {
        dot(h.at, h.kind === "rotate" ? "#a855f7" : h.kind === "origin" ? "#e88a0a" : h.count === 4 ? "#2563eb" : "#059669")
        ctx.fillStyle = "white"
        ctx.font = "bold 12px sans-serif"
        if (h.kind !== "origin") ctx.fillText(h.kind === "rotate" ? "Girar" : `${h.count}`, h.at.x + 12, h.at.y + 5)
    }
}
export function createRenderer(canvas: HTMLCanvasElement): Renderer {
    const ctx = canvas.getContext("2d")
    if (!ctx) throw Error("Canvas indisponível")
    let image: HTMLImageElement | undefined
    const layers = new Map<string, Set<Layer>>()
    return {
        load(img) {
            image = img
        },
        register(slot, layer) {
            const set = layers.get(slot) ?? new Set<Layer>()
            layers.set(slot, set)
            set.add(layer)
            return () => set.delete(layer)
        },
        destroy() {
            image = undefined
            layers.clear()
            canvas.width = canvas.height = 1
        },
        draw(frame) {
            const { camera: c, map: m, view: v } = frame,
                d = Math.min(devicePixelRatio || 1, frame.density ?? Infinity, Math.sqrt(16000000 / (v.width * v.height)))
            const w = Math.round(v.width * d),
                h = Math.round(v.height * d)
            if (canvas.width !== w || canvas.height !== h) {
                canvas.width = w
                canvas.height = h
            }
            ctx.setTransform(d, 0, 0, d, 0, 0)
            ctx.fillStyle = "#0b1322"
            ctx.fillRect(0, 0, v.width, v.height)
            ctx.save()
            ctx.translate(c.x, c.y)
            ctx.scale(c.zoom, c.zoom)
            if (image) ctx.drawImage(image, 0, 0, m.width, m.height)
            for (const slot of order) {
                if (slot === "objects") drawGrid(ctx, frame)
                for (const layer of layers.get(slot) ?? []) {
                    ctx.save()
                    layer(ctx, frame)
                    ctx.restore()
                }
            }
            if (frame.selected) {
                ctx.lineWidth = 2 / c.zoom
                ctx.strokeStyle = "#60a5fa"
                ctx.strokeRect(0, 0, m.width, m.height)
            }
            ctx.restore()
            ctx.save()
            guides(ctx, frame)
            ctx.restore()
        },
    }
}
