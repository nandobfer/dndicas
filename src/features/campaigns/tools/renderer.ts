import type { Frame } from "../maps/renderer"
import type { Point } from "../maps/geometry"
import { drawShape, shapeBox } from "../drawings/renderer"
import { boxOf, type Box } from "../maps/invalidation"
import { evaluateMeasurement, measurementPolygons, type PathMeasure } from "./measurements"
import type { Visual } from "./schema"

export type VisualMeta = { memberId: string; name: string; color: string; stroke?: number; opacity?: number; rotation?: number }
export type VisualEntry = { memberId: string; visual: Visual; at: number; name?: string; measure?: PathMeasure }

export function drawLabel(ctx: CanvasRenderingContext2D, text: string, at: Point, color: string, zoom: number) {
    if (!text) return
    const u = 1 / zoom
    ctx.save()
    ctx.font = `600 ${12 * u}px sans-serif`
    const w = ctx.measureText(text).width,
        padX = 6 * u,
        h = 20 * u,
        x = at.x - w / 2 - padX,
        y = at.y - h - 7 * u
    ctx.fillStyle = "rgba(11,19,34,.9)"
    ctx.strokeStyle = color
    ctx.lineWidth = 1.5 * u
    ctx.beginPath()
    ctx.rect(x, y, w + padX * 2, h)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = "#f8fafc"
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillText(text, at.x, y + h / 2)
    ctx.restore()
}

function drawMarker(ctx: CanvasRenderingContext2D, at: Point, color: string, zoom: number, radius: number, text: string, pulse = 0) {
    const u = 1 / zoom
    ctx.save()
    ctx.strokeStyle = color
    ctx.fillStyle = color
    ctx.lineWidth = 2.5 * u
    if (pulse) {
        ctx.globalAlpha = Math.max(0, 1 - pulse)
        ctx.beginPath()
        ctx.arc(at.x, at.y, radius * u * (1 + pulse * 1.4), 0, Math.PI * 2)
        ctx.stroke()
        ctx.globalAlpha = 1
    }
    ctx.beginPath()
    ctx.arc(at.x, at.y, radius * u, 0, Math.PI * 2)
    ctx.fillStyle = "rgba(11,19,34,.55)"
    ctx.fill()
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(at.x, at.y, Math.max(2, radius * 0.28) * u, 0, Math.PI * 2)
    ctx.fill()
    drawLabel(ctx, text, { x: at.x, y: at.y - radius * u - 3 * u }, color, zoom)
    ctx.restore()
}

/** Até onde vai um rótulo em volta do ponto dele, em pixels de tela: a largura é o máximo possível para a fonte. */
const labelReach = (text: string) => Math.max(32, 8 * text.length + 16)
/** Tudo o que `drawVisual` pinta. A medida é conferida pelo caminho clássico, sem contar como operação de motor. */
export function visualBox({ grid, camera }: Pick<Frame, "grid" | "camera">, { visual, name }: VisualEntry, meta: VisualMeta): Box {
    const u = 1 / camera.zoom
    if (visual.kind === "preview") return shapeBox(visual.shape)
    if (visual.kind !== "measure") return boxOf([visual.at], (48 + labelReach(`Atenção · ${name ?? meta.name}`)) * u)
    const g = evaluateMeasurement(grid, visual.points, visual.options, meta.rotation),
        { center: c, radius: r = 0 } = g,
        points = [...visual.points, ...g.paths.flatMap((p) => p.points), ...(g.cone ?? []), ...measurementPolygons(grid, g).flat(), ...g.labels.map(({ at }) => at)]
    if (c) points.push({ x: c.x - r, y: c.y - r }, { x: c.x + r, y: c.y + r })
    // O traço dos cantos agudos passa da largura dele.
    return boxOf(points, 5 * (visual.style?.stroke ?? meta.stroke ?? 2.5 * u) + Math.max(8, ...g.labels.map(({ text }) => labelReach(text))) * u)
}

/** Desenha um gesto temporário (apontador, ping, medição, foco ou prévia de desenho). */
export function drawVisual(ctx: CanvasRenderingContext2D, frame: Frame, entry: VisualEntry, meta: VisualMeta, now = Date.now()) {
    const { visual, at } = entry,
        color = (visual.kind === "measure" && visual.style?.color) || meta.color || "#f8fafc",
        zoom = frame.camera.zoom,
        u = 1 / zoom
    if (visual.kind === "pointer") {
        drawMarker(ctx, visual.at, color, zoom, 11, meta.name)
    } else if (visual.kind === "ping") {
        const age = Math.max(0, now - at),
            progress = Math.min(1, age / 1100)
        drawMarker(ctx, visual.at, color, zoom, 13, meta.name, progress)
    } else if (visual.kind === "focus") {
        const age = Math.max(0, now - at),
            progress = Math.min(1, age / 1400)
        drawMarker(ctx, visual.at, "#fbbf24", zoom, 18, `Atenção · ${meta.name}`, progress)
    } else if (visual.kind === "preview") {
        drawShape(ctx, visual.shape, true)
    } else if (visual.kind === "measure") {
        const g = evaluateMeasurement(frame.grid, visual.points, visual.options, meta.rotation, entry.measure)
        ctx.save()
        ctx.fillStyle = color
        ctx.strokeStyle = color
        ctx.lineWidth = visual.style?.stroke ?? meta.stroke ?? 2.5 * u
        const opacity = visual.style?.opacity ?? meta.opacity ?? 1
        ctx.globalAlpha = opacity
        if (g.cone) {
            const pts = g.cone
            ctx.globalAlpha = 0.18 * opacity
            ctx.beginPath()
            ctx.moveTo(pts[0].x, pts[0].y)
            for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y)
            ctx.closePath()
            ctx.fill()
            ctx.globalAlpha = opacity
            ctx.beginPath()
            ctx.moveTo(pts[0].x, pts[0].y)
            for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y)
            ctx.closePath()
            ctx.stroke()
        } else if (g.radius !== undefined && g.center) {
            ctx.globalAlpha = 0.18 * opacity
            ctx.beginPath()
            ctx.arc(g.center.x, g.center.y, g.radius, 0, Math.PI * 2)
            ctx.fill()
            ctx.globalAlpha = opacity
            ctx.beginPath()
            ctx.arc(g.center.x, g.center.y, g.radius, 0, Math.PI * 2)
            ctx.stroke()
        }
        for (const p of g.cone || g.radius !== undefined ? [] : measurementPolygons(frame.grid, g)) {
            ctx.globalAlpha = 0.18 * opacity
            ctx.beginPath()
            ctx.moveTo(p[0].x, p[0].y)
            for (let i = 1; i < p.length; i++) ctx.lineTo(p[i].x, p[i].y)
            ctx.closePath()
            ctx.fill()
            ctx.globalAlpha = opacity
        }
        for (const p of g.paths) {
            if (p.points.length === 1 && p.closed) continue
            if (p.closed && p.filled) continue
            ctx.beginPath()
            ctx.moveTo(p.points[0].x, p.points[0].y)
            for (let i = 1; i < p.points.length; i++) ctx.lineTo(p.points[i].x, p.points[i].y)
            if (p.closed) ctx.closePath()
            ctx.stroke()
        }
        for (const p of g.paths)
            if (p.closed && p.filled && !g.cone && g.radius === undefined) {
                ctx.beginPath()
                ctx.moveTo(p.points[0].x, p.points[0].y)
                for (let i = 1; i < p.points.length; i++) ctx.lineTo(p.points[i].x, p.points[i].y)
                ctx.closePath()
                ctx.stroke()
            }
        for (const label of g.labels) drawLabel(ctx, label.text, label.at, color, zoom)
        for (const p of g.mode === "radius" || g.mode === "cone" ? g.paths[0].points : visual.points) {
            ctx.beginPath()
            ctx.arc(p.x, p.y, 3.5 * u, 0, Math.PI * 2)
            ctx.fill()
        }
        ctx.restore()
    }
}

export function drawVisuals(
    ctx: CanvasRenderingContext2D,
    frame: Frame,
    entries: VisualEntry[],
    metaOf: (memberId: string) => VisualMeta,
    now = Date.now(),
) {
    for (const entry of entries) {
        const meta = metaOf(entry.memberId)
        drawVisual(ctx, frame, entry, entry.name ? { ...meta, name: entry.name } : meta, now)
    }
}
