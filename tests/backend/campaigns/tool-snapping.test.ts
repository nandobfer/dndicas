import { it, expect } from "vitest"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { gridToWorld, worldToGrid, createProjector } from "@/features/campaigns/maps/geometry"
import { snapPoint } from "@/features/campaigns/tools/snapping"
const grid = { ...initialGrid, x: 37, y: -49, rotation: 32, size: 100 }
it.each([0.05, 1, 16])("projeta arestas e atrai cruzamentos com tolerância de tela em zoom %s", (zoom) => {
    const point = gridToWorld(grid, { x: -1.99, y: 1.04 }),
        snap = worldToGrid(grid, snapPoint(grid, point, "edges", zoom))
    expect(snap.x).toBeCloseTo(-2)
    expect(snap.y).toBeCloseTo(zoom === 16 ? 1.04 : 1)
    const far = gridToWorld(grid, { x: -1.66, y: 0.98 })
    expect(worldToGrid(grid, snapPoint(grid, far, "edges", zoom)).x).toBeCloseTo(-1.66)
    expect(snapPoint(grid, far, "center", zoom)).toEqual(gridToWorld(grid, { x: -1.5, y: 0.5 }))
    expect(snapPoint(grid, far, "edges", zoom, true)).toBe(far)
    expect(snapPoint({ ...grid, enabled: false }, far, "edges", zoom)).toBe(far)
    expect(snapPoint(grid, far, "free", zoom)).toBe(far)
    const project = createProjector(
        { rect: { left: 70, top: 90, width: 400, height: 300 }, css: { width: 800, height: 600 } },
        { x: 100, y: 200, zoom },
    )
    expect(project.toWorld({ x: 70, y: 90 })).toEqual({ x: -100 / zoom, y: -200 / zoom })
    expect(project.toWorld({ x: 469, y: 389 })).toEqual({ x: 698 / zoom, y: 398 / zoom })
})
