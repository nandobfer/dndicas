import { add, rotate, distanceInGrid, snapToGrid, worldToGrid, type Point } from "../maps/geometry"
import type { Grid } from "../maps/schema"
import type { Options } from "./schema"

export const measureModes = ["ruler", "path", "cone", "radius", "beam", "area"] as const
export type MeasureMode = (typeof measureModes)[number]
export const measureTitles: Record<MeasureMode, string> = {
    ruler: "Régua",
    path: "Trajetória",
    cone: "Cone",
    radius: "Raio e círculo",
    beam: "Linha",
    area: "Quadrado",
}
export const initialOptions: Options = {
    mode: "ruler",
    angle: 60,
    range: 0,
    width: 1,
    snap: true,
}

const unitLabel = (grid: Grid) => (grid.unit === "m" ? "m" : "ft")
export function formatLength(grid: Grid, value: number) {
    if (!Number.isFinite(value)) return ""
    const n = Number(value.toFixed(2))
    return `${n} ${unitLabel(grid)}`
}
export function snapMeasurePoint(grid: Grid, p: Point, free: boolean, snap = true) {
    return snap ? snapToGrid({ ...grid, snap: true }, p, free) : p
}
export function measureToWorld(grid: Grid, value: number) {
    return (value / grid.distance) * grid.size
}
export function worldToMeasure(grid: Grid, distance: number) {
    return (distance / grid.size) * grid.distance
}
function diagonalSteps(grid: Grid, a: Point, b: Point) {
    const p = worldToGrid(grid, a),
        q = worldToGrid(grid, b)
    return Math.min(Math.abs(q.x - p.x), Math.abs(q.y - p.y))
}

export type PathMeasure = (grid: Grid, points: Point[]) => { segments: { a: Point; b: Point; length: number }[]; total: number }
/** Um trecho. `prior` são as diagonais dos trechos anteriores; volta com as deste somadas. */
export function measureStep(grid: Grid, a: Point, b: Point, prior: number) {
    const length = distanceInGrid(grid, a, b, prior)
    return { length, prior: grid.enabled && grid.diagonal === "alternating" ? prior + diagonalSteps(grid, a, b) : prior }
}
/** Mede uma sequência de pontos transportando a paridade das diagonais alternadas. */
export function measurePath(grid: Grid, points: Point[]) {
    const segments: { a: Point; b: Point; length: number }[] = []
    let total = 0,
        prior = 0
    for (let i = 1; i < points.length; i++) {
        const a = points[i - 1],
            b = points[i],
            step = measureStep(grid, a, b, prior)
        segments.push({ a, b, length: step.length })
        total += step.length
        prior = step.prior
    }
    return { segments, total }
}

function unitVector(a: Point, b: Point) {
    const dx = b.x - a.x,
        dy = b.y - a.y,
        length = Math.hypot(dx, dy)
    return length > 0 ? { x: dx / length, y: dy / length, length } : { x: 1, y: 0, length: 0 }
}

export function conePolygon(origin: Point, target: Point, angleDeg: number, rays = 24) {
    const d = unitVector(origin, target),
        dir = Math.atan2(d.y, d.x),
        half = ((Math.min(360, Math.max(1, angleDeg)) / 2) * Math.PI) / 180,
        points: Point[] = [origin]
    for (let i = 0; i <= rays; i++) {
        const a = dir - half + (2 * half * i) / rays
        points.push(add(origin, { x: Math.cos(a), y: Math.sin(a) }, d.length))
    }
    return points
}
export function beamCorners(origin: Point, target: Point, width: number) {
    const d = unitVector(origin, target),
        nx = -d.y * (width / 2),
        ny = d.x * (width / 2),
        offset = { x: nx, y: ny }
    return [add(origin, offset, -1), add(target, offset, -1), add(target, offset), add(origin, offset)]
}
export function squareCorner(origin: Point, target: Point) {
    const dx = target.x - origin.x,
        dy = target.y - origin.y,
        side = Math.max(Math.abs(dx), Math.abs(dy)),
        sx = (dx < 0 ? -1 : 1) * side,
        sy = (dy < 0 ? -1 : 1) * side
    return { x: origin.x + sx, y: origin.y + sy }
}

export type MeasurementGeometry = {
    mode: MeasureMode
    value: number
    label: string
    paths: { points: Point[]; closed?: boolean; filled?: boolean }[]
    labels: { at: Point; text: string }[]
    segments?: { a: Point; b: Point; length: number }[]
    cone?: Point[]
    radius?: number
    center?: Point
}
const midpoint = (a: Point, b: Point) => ({
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
})
const fail = (mode: MeasureMode): MeasurementGeometry => ({
    mode,
    value: 0,
    label: "",
    paths: [],
    labels: [],
})

/**
 * Avalia a forma de medição em coordenadas do mundo a partir da resposta visual compartilhada. `measure` troca quem soma a régua e a
 * trajetória; as áreas ficam sempre aqui.
 */
export function evaluateMeasurement(
    grid: Grid,
    points: Point[],
    options: Options,
    rotation = 0,
    measure: PathMeasure = measurePath,
): MeasurementGeometry {
    const mode = options.mode
    if (points.length < 2) return fail(mode)
    const origin = points[0]
    const last = points[points.length - 1]
    if (mode === "ruler") {
        const ends = points.length === 2 ? points : [origin, last],
            p = measure(grid, ends)
        const label = formatLength(grid, p.total)
        return {
            mode,
            value: p.total,
            label,
            paths: [{ points: [origin, last] }],
            labels: [{ at: midpoint(origin, last), text: label }],
            segments: p.segments,
        }
    }
    if (mode === "path") {
        const p = measure(grid, points),
            labels = p.segments.map((s) => ({
                at: midpoint(s.a, s.b),
                text: formatLength(grid, s.length),
            }))
        const total = formatLength(grid, p.total)
        labels.push({ at: last, text: total })
        return {
            mode,
            value: p.total,
            label: total,
            paths: [{ points }],
            labels,
            segments: p.segments,
        }
    }
    const d = unitVector(origin, last)
    if (mode === "cone") {
        const length = options.range > 0 ? measureToWorld(grid, options.range) : d.length,
            target = add(origin, d, length),
            value = worldToMeasure(grid, length),
            label = `${formatLength(grid, value)} · ${options.angle}°`,
            pointsArc = conePolygon(origin, target, options.angle)
        return {
            mode,
            value,
            label,
            paths: [{ points: [origin, target] }],
            labels: [{ at: target, text: label }],
            segments: [{ a: origin, b: target, length: value }],
            cone: pointsArc,
        }
    }
    if (mode === "radius") {
        const length = options.range > 0 ? measureToWorld(grid, options.range) : d.length,
            target = add(origin, d, length),
            value = worldToMeasure(grid, length),
            label = `Raio ${formatLength(grid, value)} · Diâmetro ${formatLength(grid, value * 2)}`
        return {
            mode,
            value,
            label,
            paths: [{ points: [origin, target] }, { points: [{ ...origin }], closed: true }],
            labels: [{ at: target, text: label }],
            segments: [{ a: origin, b: target, length: value }],
            radius: length,
            center: origin,
        }
    }
    if (mode === "beam") {
        const length = d.length,
            value = worldToMeasure(grid, length),
            widthWorld = measureToWorld(grid, options.width),
            label = `${formatLength(grid, value)} × ${formatLength(grid, options.width)}`
        const corners = beamCorners(origin, last, widthWorld)
        return {
            mode,
            value,
            label,
            paths: [{ points: corners, closed: true, filled: true }, { points: [origin, last] }],
            labels: [{ at: midpoint(origin, last), text: label }],
            segments: [{ a: origin, b: last, length: value }],
        }
    }
    // Quadrado: lado igual nas duas dimensões, preservando o quadrante do arraste.
    const c = squareCorner(origin, add(origin, rotate(add(last, origin, -1), -rotation))),
        sideWorld = Math.max(Math.abs(c.x - origin.x), Math.abs(c.y - origin.y)),
        value = worldToMeasure(grid, sideWorld),
        label = formatLength(grid, value),
        corner2 = { x: c.x, y: origin.y },
        corner4 = { x: origin.x, y: c.y },
        orient = (p: Point) => add(origin, rotate(add(p, origin, -1), rotation))
    return {
        mode: "area",
        value,
        label,
        paths: [{ points: [origin, corner2, c, corner4].map(orient), closed: true, filled: true }],
        labels: [{ at: midpoint(origin, orient(c)), text: label }],
        segments: [{ a: origin, b: orient(corner2), length: value }],
    }
}

/** Desenha formas auxiliares de cone/círculo que não são expressas por polígonos completos. */
export function fillMeasurement(ctx: CanvasRenderingContext2D, geometry: MeasurementGeometry) {
    if (geometry.cone) {
        const pts = geometry.cone
        ctx.beginPath()
        ctx.moveTo(pts[0].x, pts[0].y)
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y)
        ctx.closePath()
        ctx.fill()
        return true
    }
    if (geometry.radius !== undefined && geometry.center) {
        ctx.beginPath()
        ctx.arc(geometry.center.x, geometry.center.y, geometry.radius, 0, Math.PI * 2)
        ctx.fill()
        return true
    }
    return false
}

/** Regrava o polígono de medição para que os testes possam inspecionar a geometria exata. */
export function measurementPolygons(grid: Grid, geometry: MeasurementGeometry) {
    const out: Point[][] = []
    for (const p of geometry.paths) if (p.closed && p.filled) out.push(p.points)
    if (geometry.cone) out.push(geometry.cone)
    if (geometry.radius !== undefined && geometry.center) {
        const pts: Point[] = []
        for (let i = 0; i < 32; i++) {
            const a = (i / 32) * Math.PI * 2
            pts.push({
                x: geometry.center.x + Math.cos(a) * geometry.radius,
                y: geometry.center.y + Math.sin(a) * geometry.radius,
            })
        }
        out.push(pts)
    }
    void grid
    return out
}
