import { worldToGrid, gridToWorld, snapToGrid, type Point } from "../maps/geometry"
import type { Grid } from "../maps/schema"
export type Snap = "center" | "edges" | "free"
export function snapPoint(grid: Grid, p: Point, mode: Snap, zoom: number, shift = false) {
    if (!grid.enabled || shift || mode === "free") return p
    if (mode === "center") return snapToGrid({ ...grid, snap: true }, p)
    const q = worldToGrid(grid, p),
        x = Math.round(q.x),
        y = Math.round(q.y),
        dx = Math.abs(q.x - x),
        dy = Math.abs(q.y - y)
    const cross = Math.hypot(dx, dy) <= Math.min(0.25, 8 / (zoom * grid.size))
    return gridToWorld(grid, { x: cross || dx <= dy ? x : q.x, y: cross || dy < dx ? y : q.y })
}
