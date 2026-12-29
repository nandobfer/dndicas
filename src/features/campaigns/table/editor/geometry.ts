import { add, type Point } from "../../maps/geometry"
import type { Grid } from "../../maps/schema"
import type { Drawing } from "../../drawings/schema"
import type { View } from "../../tokens/schema"
import { shapeBounds, shapeCenter, shapeWorldPoints } from "../../drawings/geometry"
import { tokenBounds, snapTokenPosition } from "../../tokens/geometry"
import { snapPoint, type Snap } from "../../tools/snapping"
export function groupCenter(tokens: View[], drawings: Drawing[], g: Grid) {
    return shapeCenter(
        [...tokens.map((t) => tokenBounds(t, g.size)), ...drawings.map((d) => shapeBounds(d.shape, g))].flatMap((b) => [b.min, b.max]),
    )
}
export function groupOffset(t: View | undefined, d: Drawing, grid: Grid, delta: Point, mode: Snap, zoom: number, free: boolean, land?: (p: Point) => Point) {
    const origin = t?.position ?? shapeWorldPoints(d.shape)[0],
        point = add(origin, delta)
    const end = t ? land?.(point) ?? snapTokenPosition(grid, point, t.size, free) : snapPoint(grid, point, mode, zoom, free)
    return add(end, origin, -1)
}
