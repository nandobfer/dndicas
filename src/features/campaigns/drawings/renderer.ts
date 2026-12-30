import type { Frame } from "../maps/renderer"
import type { Point } from "../maps/geometry"
import { shapeBounds, shapeWorldPoints, textLines } from "./geometry"
import type { Drawing, Shape } from "./schema"
import { boxOf, type Box } from "../maps/invalidation"

function strokePath(ctx: CanvasRenderingContext2D, pts: Point[], close = false) {
    if (!pts.length) return
    ctx.beginPath()
    ctx.moveTo(pts[0].x, pts[0].y)
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y)
    if (close) ctx.closePath()
}
function smoothPath(ctx: CanvasRenderingContext2D, pts: Point[]) {
    if (pts.length < 2) return
    ctx.beginPath()
    ctx.moveTo(pts[0].x, pts[0].y)
    if (pts.length === 2) {
        ctx.lineTo(pts[1].x, pts[1].y)
        return
    }
    for (let i = 1; i < pts.length - 1; i++) {
        const p = pts[i],
            q = pts[i + 1],
            mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }
        ctx.quadraticCurveTo(p.x, p.y, mid.x, mid.y)
    }
    const last = pts[pts.length - 1]
    ctx.lineTo(last.x, last.y)
}
function arrowHead(ctx: CanvasRenderingContext2D, a: Point, b: Point, size: number) {
    const angle = Math.atan2(b.y - a.y, b.x - a.x),
        spread = Math.PI / 7
    ctx.beginPath()
    ctx.moveTo(b.x, b.y)
    ctx.lineTo(b.x - Math.cos(angle - spread) * size, b.y - Math.sin(angle - spread) * size)
    ctx.lineTo(b.x - Math.cos(angle + spread) * size, b.y - Math.sin(angle + spread) * size)
    ctx.closePath()
    ctx.fill()
}
function textBlock(ctx: CanvasRenderingContext2D, shape: Shape) {
    const p = shape.points[0]
    ctx.save()
    ctx.translate(p.x, p.y)
    if (shape.rotation) ctx.rotate((shape.rotation * Math.PI) / 180)
    ctx.font = `${shape.font}px sans-serif`
    ctx.textBaseline = "alphabetic"
    ctx.fillStyle = shape.color
    ctx.strokeStyle = shape.color
    if (shape.kind === "note") {
        const r = shape.font * 0.7
        ctx.beginPath()
        ctx.arc(0, 0, r, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = "#0b1322"
        ctx.font = `bold ${shape.font * 0.9}px sans-serif`
        ctx.textAlign = "center"
        ctx.textBaseline = "middle"
        ctx.fillText("!", 0, 1)
        ctx.fillStyle = shape.color
        ctx.textAlign = "left"
        ctx.textBaseline = "alphabetic"
        ctx.font = `${shape.font}px sans-serif`
    }
    const dx = shape.kind === "note" ? shape.font * 1.4 : 0,
        dy = shape.kind === "note" ? shape.font * 0.3 : 0
    const lines = textLines(shape.text)
    lines.forEach((line, i) => {
        const y = dy + shape.font + i * shape.font * 1.2
        ctx.lineWidth = Math.max(2, shape.font / 8)
        ctx.strokeStyle = "#0b1322"
        ctx.lineJoin = "round"
        ctx.strokeText(line, dx, y)
        ctx.fillStyle = shape.color
        ctx.fillText(line, dx, y)
    })
    ctx.restore()
}

/** Tudo o que `drawShape` pinta. A largura do texto é o máximo possível, porque a fonte é a do aparelho. */
export function shapeBox(shape: Shape): Box {
    const { kind, points, font, stroke } = shape,
        [a, b] = points
    if (kind === "text" || kind === "note") {
        const lines = textLines(shape.text),
            right = font * (2 + 1.3 * Math.max(1, ...lines.map((line) => line.length))),
            low = font * (2 + 1.2 * lines.length),
            angle = (shape.rotation * Math.PI) / 180,
            [cos, sin] = [Math.cos(angle), Math.sin(angle)]
        const corners = [
            [-font, -font],
            [right, -font],
            [right, low],
            [-font, low],
        ].map(([x, y]) => ({ x: a.x + x * cos - y * sin, y: a.y + x * sin + y * cos }))
        return boxOf(corners, font / 4 + 2)
    }
    const margin = Math.max(8, stroke * 3) + stroke
    if (kind === "circle") return boxOf([a], Math.hypot(b.x - a.x, b.y - a.y) + margin)
    if (kind === "ellipse") return boxOf([{ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }], Math.hypot(b.x - a.x, b.y - a.y) / 2 + margin)
    return boxOf(shapeWorldPoints(shape), margin)
}
export function drawingSelectionBox(shape: Shape, frame: Pick<Frame, "grid" | "camera">): Box {
    const { min, max } = shapeBounds(shape, frame.grid)
    return boxOf([min, max], 10 / frame.camera.zoom)
}

/** Renderiza uma forma persistente ou a prévia em elaboração, em coordenadas do mundo. */
export function drawShape(ctx: CanvasRenderingContext2D, shape: Shape, preview = false) {
    const pts = shapeWorldPoints(shape)
    ctx.save()
    ctx.globalAlpha = shape.opacity * (preview ? 0.8 : 1)
    ctx.strokeStyle = shape.color
    ctx.fillStyle = shape.color
    ctx.lineWidth = shape.stroke
    ctx.lineJoin = "round"
    ctx.lineCap = "round"
    if (shape.kind === "text" || shape.kind === "note") {
        textBlock(ctx, shape)
        ctx.restore()
        return
    }
    if (shape.kind === "pen") {
        smoothPath(ctx, pts)
        ctx.stroke()
    } else if (shape.kind === "line" || shape.kind === "arrow") {
        strokePath(ctx, pts)
        ctx.stroke()
        if (shape.kind === "arrow" && pts.length >= 2)
            arrowHead(ctx, pts[pts.length - 2], pts[pts.length - 1], Math.max(8, shape.stroke * 3))
    } else if (shape.kind === "circle") {
        const center = shape.points[0],
            r = Math.hypot(shape.points[1].x - center.x, shape.points[1].y - center.y)
        ctx.beginPath()
        ctx.arc(center.x, center.y, r, 0, Math.PI * 2)
        if (shape.fill) {
            ctx.globalAlpha *= 0.25
            ctx.fill()
            ctx.globalAlpha = shape.opacity * (preview ? 0.8 : 1)
        }
        ctx.stroke()
    } else if (shape.kind === "ellipse") {
        const [a, b] = shape.points,
            cx = (a.x + b.x) / 2,
            cy = (a.y + b.y) / 2,
            rx = Math.max(0.001, Math.abs(a.x - b.x) / 2),
            ry = Math.max(0.001, Math.abs(a.y - b.y) / 2)
        ctx.save()
        ctx.translate(cx, cy)
        if (shape.rotation) ctx.rotate((shape.rotation * Math.PI) / 180)
        ctx.beginPath()
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2)
        if (shape.fill) {
            ctx.globalAlpha *= 0.25
            ctx.fill()
            ctx.globalAlpha = shape.opacity * (preview ? 0.8 : 1)
        }
        ctx.stroke()
        ctx.restore()
    } else if (shape.kind === "rect" || shape.kind === "square") {
        strokePath(ctx, pts, true)
        if (shape.fill) {
            ctx.globalAlpha *= 0.25
            ctx.fill()
            ctx.globalAlpha = shape.opacity * (preview ? 0.8 : 1)
        }
        ctx.stroke()
    } else {
        strokePath(ctx, pts, true)
        if (shape.fill) {
            ctx.globalAlpha *= 0.25
            ctx.fill()
            ctx.globalAlpha = shape.opacity * (preview ? 0.8 : 1)
        }
        ctx.stroke()
    }
    ctx.restore()
}

export function drawDrawings(ctx: CanvasRenderingContext2D, items: Drawing[], override?: { id: string; shape: Shape }) {
    for (const item of items) drawShape(ctx, override && item.id === override.id ? override.shape : item.shape)
}

export function drawDrawingSelection(ctx: CanvasRenderingContext2D, shape: Shape, frame: Frame, editable: boolean) {
    const b = shapeBounds(shape, frame.grid),
        u = 1 / frame.camera.zoom,
        color = editable ? "#38bdf8" : "#94a3b8"
    ctx.save()
    ctx.strokeStyle = color
    ctx.lineWidth = 2 * u
    ctx.setLineDash(editable ? [] : [5 * u, 4 * u])
    ctx.strokeRect(b.min.x, b.min.y, b.max.x - b.min.x, b.max.y - b.min.y)
    if (editable) {
        const corners = [b.min, { x: b.max.x, y: b.min.y }, b.max, { x: b.min.x, y: b.max.y }]
        ctx.fillStyle = "#fff"
        for (const p of corners) {
            ctx.beginPath()
            ctx.arc(p.x, p.y, 4 * u, 0, Math.PI * 2)
            ctx.fill()
            ctx.stroke()
        }
    }
    ctx.restore()
}
