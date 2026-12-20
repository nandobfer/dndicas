import { it, expect } from "vitest"
import { gridToWorld } from "@/features/campaigns/maps/geometry"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { snapBarrierPoint, projectPointToSegment } from "@/features/campaigns/barriers/geometry"
import { emptyGraph } from "@/features/campaigns/barriers/schema"
import { corridor } from "./barrier-fixture"

it("converte tolerância para o mundo e limita o encaixe mesmo com o mapa afastado", () => {
    const g = emptyGraph(),
        grid = { ...initialGrid, enabled: true, rotation: 37 }
    const p = gridToWorld(grid, { x: -10, y: -7 })
    const near = { x: p.x + 3, y: p.y }
    expect(snapBarrierPoint(g, near, grid, 2, false)).toEqual(p)
    expect(snapBarrierPoint(g, near, grid, 4, false)).toEqual(near)
    expect(snapBarrierPoint(g, near, grid, 2, true)).toEqual(near)
    const far = { x: p.x + grid.size / 3, y: p.y }
    expect(snapBarrierPoint(g, far, grid, 0.05, false)).toEqual(far)
})
it("prioriza vértices e limita a projeção às extremidades", () => {
    const graph = corridor()
    const a = { x: 105, y: -70 },
        b = { x: 105, y: 140 }
    expect(snapBarrierPoint(graph, { x: 107, y: -67 }, initialGrid, 1, false)).toEqual(a)
    expect(projectPointToSegment({ x: 107, y: -90 }, { a, b }).point).toEqual(a)
    expect(projectPointToSegment({ x: 110, y: 190 }, { a, b }).point).toEqual(b)
})
