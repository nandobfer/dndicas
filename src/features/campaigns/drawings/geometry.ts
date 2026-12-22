import { add, rotate, type Point } from "../maps/geometry"
import type { Grid } from "../maps/schema"
import { onHandle, type Intent } from "../table/touch"
import { evaluateMeasurement, measurementPolygons } from "../tools/measurements"
import { defaults, shape as shapeSchema, type Drawing, type Shape } from "./schema"

export type DrawKind = "pen" | "line" | "arrow" | "rect" | "square" | "circle" | "ellipse" | "polygon"
export const drawKinds: DrawKind[] = ["pen", "line", "arrow", "rect", "square", "circle", "ellipse", "polygon"]
export const drawTitles: Record<DrawKind, string> = {
    pen: "Desenho livre",
    line: "Linha",
    arrow: "Seta",
    rect: "Retângulo",
    square: "Quadrado",
    circle: "Círculo",
    ellipse: "Elipse",
    polygon: "Polígono",
}
export const styleDefaults = { ...defaults }

export function newShape(
    kind: Shape["kind"],
    points: Point[],
    style: Partial<Omit<Shape, "kind" | "points" | "text">> = {},
    text = "",
): Shape | null {
    const parsed = shapeSchema.safeParse({
        kind,
        points,
        text,
        color: style.color ?? defaults.color,
        stroke: style.stroke ?? defaults.stroke,
        opacity: style.opacity ?? defaults.opacity,
        fill: style.fill ?? defaults.fill,
        font: style.font ?? defaults.font,
        rotation: style.rotation ?? defaults.rotation,
        ...(style.options ? { options: style.options } : {}),
    })
    return parsed.success ? parsed.data : null
}

export function shapeCenter(points: Point[]) {
    let minX = Infinity,
        minY = Infinity,
        maxX = -Infinity,
        maxY = -Infinity
    for (const p of points) {
        minX = Math.min(minX, p.x)
        minY = Math.min(minY, p.y)
        maxX = Math.max(maxX, p.x)
        maxY = Math.max(maxY, p.y)
    }
    return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 }
}
export function rotateAround(p: Point, center: Point, deg: number) {
    if (!deg) return { ...p }
    return add(center, rotate(add(p, center, -1), deg))
}
export function shapeWorldPoints(shape: Shape) {
    if (shape.kind === "circle") return shape.points
    const [a, b] = shape.points
    const points =
        shape.kind === "rect" || shape.kind === "square" || shape.kind === "ellipse"
            ? [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }]
            : shape.points
    if (!shape.rotation) return points
    const c = shapeCenter(shape.points)
    return points.map((p) => rotateAround(p, c, shape.rotation))
}
export function textLines(text: string) {
    return text.replace(/\r/g, "").split("\n").slice(0, 40)
}
export function shapeBounds(shape: Shape, grid?: Grid) {
    let pts = shapeWorldPoints(shape)
    if (grid && shape.options) {
        const g = evaluateMeasurement(grid, pts, shape.options, shape.rotation)
        pts = [...g.paths.flatMap((p) => p.points), ...measurementPolygons(grid, g).flat()]
    }
    if (shape.kind === "text" || shape.kind === "note") {
        const p = pts[0],
            lines = textLines(shape.text),
            width = Math.max(1, ...lines.map((line) => Array.from(line).length)) * shape.font * 0.62
        const height = Math.max(1, lines.length) * shape.font * 1.2
        const r = shape.kind === "note" ? shape.font * 0.7 : 0
        const box = [
            { x: p.x - r, y: p.y - r },
            { x: p.x + width + 2 * r, y: p.y + height + 0.5 * r },
        ]
        const corners = shapeWorldPoints({ ...shape, points: box, kind: "rect", rotation: 0 })
        pts = corners.map((q) => rotateAround(q, p, shape.rotation))
    }
    let minX = Infinity,
        minY = Infinity,
        maxX = -Infinity,
        maxY = -Infinity
    for (const p of pts) {
        minX = Math.min(minX, p.x)
        minY = Math.min(minY, p.y)
        maxX = Math.max(maxX, p.x)
        maxY = Math.max(maxY, p.y)
    }
    if (shape.kind === "circle") {
        const r = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
        return {
            min: { x: pts[0].x - r, y: pts[0].y - r },
            max: { x: pts[0].x + r, y: pts[0].y + r },
        }
    }
    return { min: { x: minX, y: minY }, max: { x: maxX, y: maxY } }
}
export function translateShape(shape: Shape, delta: Point): Shape {
    return { ...shape, points: shape.points.map((p) => add(p, delta)) }
}
export function resizeAnchor(shape: Shape, point: Point, tolerance: number, grid?: Grid) {
    const { min, max } = shapeBounds(shape, grid)
    const corners = [min, { x: max.x, y: min.y }, max, { x: min.x, y: max.y }]
    const i = corners.findIndex((q) => Math.hypot(q.x - point.x, q.y - point.y) <= tolerance)
    return i < 0 ? undefined : corners[(i + 2) % 4]
}
/** Canto sob o dedo no arraste. O toque curto nunca redimensiona. */
export function touchAnchor(shape: Shape, p: Point, zoom: number, intent: Intent, grid?: Grid) {
    if (intent !== "drag") return
    const { min, max } = shapeBounds(shape, grid),
        center = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2 }
    const corners = [min, { x: max.x, y: min.y }, max, { x: min.x, y: max.y }]
    const nearest = corners
        .map((corner, i) => ({ corner, opposite: corners[(i + 2) % 4], at: Math.hypot(corner.x - p.x, corner.y - p.y) }))
        .sort((a, b) => a.at - b.at)[0]
    return onHandle(nearest.corner, center, p, zoom) ? nearest.opposite : undefined
}
function dimensions({ options: o }: Shape, k: number) {
    return o ? { options: { ...o, range: o.range * k, width: o.mode === "beam" ? o.width * k : o.width } } : {}
}
export function transformDrag(shape: Shape, start: Point, end: Point, anchor?: Point): Shape {
    if (!anchor) return translateShape(shape, add(end, start, -1))
    const factor = Math.max(
        0.05,
        Math.hypot(end.x - anchor.x, end.y - anchor.y) / Math.max(0.001, Math.hypot(start.x - anchor.x, start.y - anchor.y)),
    )
    const text = shape.kind === "text" || shape.kind === "note"
    const font = text ? Math.max(8, Math.min(128, shape.font * factor)) : shape.font
    return {
        ...shape,
        ...dimensions(shape, factor),
        font,
        points: shape.points.map((p) => add(anchor, add(p, anchor, -1), text ? font / shape.font : factor)),
    }
}
export function rotateShape(shape: Shape, deg: number): Shape {
    const rotation = ((((shape.rotation + deg + 180) % 360) + 360) % 360) - 180
    return { ...shape, rotation }
}
export function scaleShape(shape: Shape, factor: number): Shape {
    const c = shape.kind === "circle" || shape.options?.mode === "radius" ? shape.points[0] : shapeCenter(shape.points)
    return {
        ...shape,
        ...dimensions(shape, factor),
        points: shape.points.map((p) => add(c, add(p, c, -1), factor)),
    }
}
export function normalizeSquare(origin: Point, target: Point) {
    const dx = target.x - origin.x,
        dy = target.y - origin.y,
        side = Math.max(Math.abs(dx), Math.abs(dy))
    return {
        x: origin.x + (dx < 0 ? -side : side),
        y: origin.y + (dy < 0 ? -side : side),
    }
}

/** Reduz pontos colineares próximos mantendo os extremos do traço livre. */
export function simplifyStroke(points: Point[], tolerance = 2): Point[] {
    const clean: Point[] = []
    for (const p of points) {
        const last = clean[clean.length - 1]
        if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 0.0001) clean.push(p)
    }
    if (clean.length <= 2) return clean
    const keep = new Uint8Array(clean.length)
    keep[0] = keep[clean.length - 1] = 1
    const stack: [number, number][] = [[0, clean.length - 1]]
    while (stack.length) {
        const [a, b] = stack.pop()!,
            p = clean[a],
            q = clean[b]
        let max = 0,
            index = -1
        for (let i = a + 1; i < b; i++) {
            const d = segmentDistance(clean[i], p, q)
            if (d > max) {
                max = d
                index = i
            }
        }
        if (index > 0 && max > tolerance) {
            keep[index] = 1
            stack.push([a, index], [index, b])
        }
    }
    return clean.filter((_, i) => keep[i])
}
function segmentDistance(p: Point, a: Point, b: Point) {
    const dx = b.x - a.x,
        dy = b.y - a.y,
        len2 = dx * dx + dy * dy
    if (!len2) return Math.hypot(p.x - a.x, p.y - a.y)
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2))
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}
function pointInPolygon(p: Point, poly: Point[]) {
    let inside = false
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i],
            b = poly[j]
        if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y || 1e-9) + a.x) inside = !inside
    }
    return inside
}
export function hitMeasurement(shape: Shape, point: Point, grid: Grid, tolerance: number, outline = false) {
    if (!shape.options) return false
    const geometry = evaluateMeasurement(grid, shapeWorldPoints(shape), shape.options, shape.rotation)
    if (geometry.center && geometry.radius !== undefined) {
        const d = Math.hypot(point.x - geometry.center.x, point.y - geometry.center.y) - geometry.radius
        if (outline ? Math.abs(d) <= tolerance : d <= tolerance) return true
    }
    for (const polygon of measurementPolygons(grid, geometry)) {
        if (!outline && pointInPolygon(point, polygon)) return true
        if (polygon.some((p, i) => segmentDistance(point, p, polygon[(i + 1) % polygon.length]) <= tolerance)) return true
    }
    return geometry.paths.some(({ points }) => points.some((p, i) => i > 0 && segmentDistance(point, points[i - 1], p) <= tolerance))
}
export function hitTestShape(shape: Shape, point: Point, tolerance = 6, grid?: Grid): boolean {
    if (shape.kind === "measure" && grid) return hitMeasurement(shape, point, grid, tolerance + shape.stroke / 2)
    const c = shapeCenter(shape.points),
        p = shape.rotation && shape.kind !== "circle" ? rotateAround(point, c, -shape.rotation) : point,
        pts = shape.points,
        tol = tolerance + shape.stroke / 2
    if (shape.kind === "text" || shape.kind === "note") {
        const b = shapeBounds({ ...shape, rotation: 0 }),
            a = pts[0]
        if (shape.kind === "note") {
            const r = shape.font * 0.7
            if (Math.hypot(p.x - a.x, p.y - a.y) <= r + tol) return true
        }
        return p.x >= b.min.x - tol && p.x <= b.max.x + tol && p.y >= b.min.y - tol && p.y <= b.max.y + tol
    }
    if (shape.kind === "measure" || shape.kind === "pen" || shape.kind === "line" || shape.kind === "arrow") {
        for (let i = 1; i < pts.length; i++) if (segmentDistance(p, pts[i - 1], pts[i]) <= tol) return true
        return false
    }
    if (shape.kind === "polygon") {
        if (shape.fill && pointInPolygon(p, pts)) return true
        for (let i = 0; i < pts.length; i++) if (segmentDistance(p, pts[i], pts[(i + 1) % pts.length]) <= tol) return true
        return false
    }
    if (shape.kind === "circle") {
        const r = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y),
            d = Math.hypot(p.x - pts[0].x, p.y - pts[0].y)
        return shape.fill ? d <= r + tol : Math.abs(d - r) <= tol
    }
    const [a, b] = pts,
        minX = Math.min(a.x, b.x),
        minY = Math.min(a.y, b.y),
        maxX = Math.max(a.x, b.x),
        maxY = Math.max(a.y, b.y)
    if (shape.kind === "ellipse") {
        const rx = Math.max(0.001, (maxX - minX) / 2),
            ry = Math.max(0.001, (maxY - minY) / 2),
            cx = (minX + maxX) / 2,
            cy = (minY + maxY) / 2,
            norm = ((p.x - cx) / rx) ** 2 + ((p.y - cy) / ry) ** 2
        if (shape.fill && norm <= 1) return true
        return Math.abs(Math.sqrt(norm) - 1) * Math.min(rx, ry) <= tol
    }
    const near = (x: number, y: number) => Math.abs(p.x - x) + Math.abs(p.y - y) <= tol * 1.42
    if (p.x >= minX - tol && p.x <= maxX + tol && p.y >= minY - tol && p.y <= maxY + tol) {
        if (shape.fill && p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY) return true
        return (
            near(minX, minY) ||
            near(maxX, minY) ||
            near(maxX, maxY) ||
            near(minX, maxY) ||
            (p.x >= minX && p.x <= maxX && Math.abs(p.y - minY) <= tol) ||
            (p.x >= minX && p.x <= maxX && Math.abs(p.y - maxY) <= tol) ||
            (p.y >= minY && p.y <= maxY && Math.abs(p.x - minX) <= tol) ||
            (p.y >= minY && p.y <= maxY && Math.abs(p.x - maxX) <= tol)
        )
    }
    return false
}
export function hitTestDrawing(drawings: Drawing[], point: Point, tolerance = 6, grid?: Grid) {
    for (let i = drawings.length - 1; i >= 0; i--) if (hitTestShape(drawings[i].shape, point, tolerance, grid)) return drawings[i]
    return undefined
}
