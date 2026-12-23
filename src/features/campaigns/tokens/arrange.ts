import type { Grid } from "../maps/schema"
import { gridToWorld, worldToGrid, type Point } from "../maps/geometry"

/** Fichas lado a lado, sem se sobrepor, em volta de um ponto. As posições seguem a ordem recebida. Módulo puro. */
export function clusterPositions(sides: readonly number[], grid: Grid, center: Point): Point[] {
    const boxes = sides.map((side, i) => ({ i, cells: Math.max(1, Math.ceil(side)) })).sort((a, b) => b.cells - a.cells || a.i - b.i)
    const width = Math.max(boxes[0]?.cells ?? 1, Math.ceil(Math.sqrt(boxes.reduce((sum, box) => sum + box.cells ** 2, 0))))
    const spots: Point[] = []
    let x = 0, y = 0, tall = 0, wide = 0
    for (const { i, cells } of boxes) {
        if (x + cells > width) [x, y, tall] = [0, y + tall, 0]
        spots[i] = { x: x + cells / 2, y: y + cells / 2 }
        x += cells
        tall = Math.max(tall, cells)
        wide = Math.max(wide, x)
    }
    // O canto fica numa linha da grade: cada ficha cai inteira nas suas casas.
    const at = worldToGrid(grid, center)
    const corner = { x: Math.round(at.x - wide / 2), y: Math.round(at.y - (y + tall) / 2) }
    return spots.map((spot) => gridToWorld(grid, { x: spot.x + corner.x, y: spot.y + corner.y }))
}
