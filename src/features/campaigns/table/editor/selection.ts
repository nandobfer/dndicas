import type { Drawing } from "../../drawings/schema"
import type { View } from "../../tokens/schema"
import type { Grid } from "../../maps/schema"
import type { Point } from "../../maps/geometry"
import { hitTestToken, resolveTokenOrder, tokensInSelection, touchToken } from "../../tokens/geometry"
import { hitMeasurement, hitTestShape, shapeBounds, shapeWorldPoints } from "../../drawings/geometry"
import { evaluateMeasurement, measurementPolygons } from "../../tools/measurements"
import type { Ref } from "./schema"
export const tokenRef = ({ id, revision }: View): Ref => ({ type: "token", id, revision })
export const drawingRef = ({ id, revision }: Drawing): Ref => ({ type: "drawing", id, revision })
export const matches = (a: Ref, b: Ref) => a.id === b.id && a.type === b.type
export function selectHit(current: Ref[], hit: Ref, toggle: boolean) {
    const inside = current.some((r) => matches(r, hit))
    return toggle ? (inside ? current.filter((r) => !matches(r, hit)) : [...current, hit]) : inside ? current : [hit]
}
/** `reach`: alcance do dedo, em pixels de tela. O acerto exato sempre vem antes. */
export function candidates(tokens: View[], drawings: Drawing[], grid: Grid, p: Point, zoom: number, reach?: number) {
    const hits = tokens
            .filter((t) => hitTestToken([t], p, grid.size))
            .sort(resolveTokenOrder)
            .reverse()
            .map(tokenRef),
        areas: Ref[] = []
    const tolerance = 8 / zoom
    for (const d of [...drawings].reverse()) {
        const s = d.shape
        if (!hitTestShape(s, p, tolerance, grid)) continue
        const outline = s.options
            ? hitMeasurement(s, p, grid, tolerance + s.stroke / 2, true)
            : hitTestShape({ ...s, fill: false }, p, tolerance)
        ;(outline ? hits : areas).push(drawingRef(d))
    }
    if (reach && !hits.length) {
        const token = touchToken(tokens, p, grid.size, reach / zoom),
            drawing = [...drawings].reverse().find((d) => hitTestShape(d.shape, p, reach / zoom, grid))
        if (token) hits.push(tokenRef(token))
        else if (!areas.length && drawing) hits.push(drawingRef(drawing))
    }
    return hits.concat(areas)
}
export function marquee(tokens: View[], drawings: Drawing[], grid: Grid, a: Point, b: Point) {
    const min = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) }
    const max = { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) }
    // Interseção dos intervalos do segmento dentro de cada eixo do retângulo.
    function crosses(p: Point, q: Point) {
        let from = 0, to = 1
        for (const axis of ["x", "y"] as const) {
            const delta = q[axis] - p[axis]
            if (!delta) {
                if (p[axis] < min[axis] || p[axis] > max[axis]) return false
                continue
            }
            const lo = (min[axis] - p[axis]) / delta, hi = (max[axis] - p[axis]) / delta
            from = Math.max(from, Math.min(lo, hi))
            to = Math.min(to, Math.max(lo, hi))
        }
        return from <= to
    }
    return [
        ...tokensInSelection(tokens, a, b, grid.size).map(tokenRef),
        ...drawings
            .filter((d) => {
                const s = d.shape
                if (s.options) {
                    const g = evaluateMeasurement(grid, shapeWorldPoints(s), s.options, s.rotation)
                    if (hitMeasurement(s, a, grid, 0)) return true
                    if (g.paths.some(({points}) => points.some((p,i) => i > 0 && crosses(points[i-1], p)))) return true
                    return measurementPolygons(grid, g).some(poly => poly.some((p,i) => crosses(p, poly[(i+1)%poly.length])))
                }
                const bounds = shapeBounds(s, grid)
                return bounds.max.x >= min.x && bounds.min.x <= max.x && bounds.max.y >= min.y && bounds.min.y <= max.y
            })
            .map(drawingRef),
    ]
}
