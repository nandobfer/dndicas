import { it, expect } from "vitest"
import { createProjector, gridToWorld } from "@/features/campaigns/maps/geometry"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { measurePath, evaluateMeasurement, initialOptions, snapMeasurePoint } from "@/features/campaigns/tools/measurements"
it.each([0.001, 1, 64])("projeção com deslocamento, DPR e escala CSS: %s", (zoom) => {
    const p = createProjector(
        {
            rect: { left: 24, top: 60, width: 400, height: 300 },
            css: { width: 800, height: 600 },
            resolution: { width: 1600, height: 1200 },
        },
        { x: -10, y: -20, zoom },
    )
    for (const x of [0, 799]) {
        const client = { x: 24 + x / 2, y: 60 + x / 4 },
            world = { x: (x + 10) / zoom, y: (x / 2 + 20) / zoom }
        expect(p.toWorld(client)).toEqual(world)
        expect(p.toClient(world)).toEqual(client)
        expect(p.toInternal(client)).toEqual({ x: x * 2, y: x })
    }
})
it.each([1.5, 5])("diagonais contínuas, inclusive com grade rotacionada: %s", (distance) => {
    const g = { ...initialGrid, distance, rotation: 37, x: 18, y: -10 },
        points = [0, 1, 2, 3, 4].map((x) => gridToWorld(g, { x, y: x }))
    expect(measurePath(g, points).total).toBeCloseTo(4 * distance)
    expect(measurePath({ ...g, diagonal: "alternating" }, points).total).toBeCloseTo(6 * distance)
    expect(measurePath({ ...g, enabled: false }, points).total).toBeCloseTo(4 * Math.SQRT2 * distance)
    expect(measurePath({ ...g, diagonal: "euclidean" }, points).total).toBeCloseTo(4 * Math.SQRT2 * distance)
    expect(snapMeasurePoint(g, points[0], true)).toEqual(points[0])
    expect(snapMeasurePoint(g, points[0], false, false)).toEqual(points[0])
    expect(snapMeasurePoint(g, points[0], false)).toEqual(gridToWorld(g, { x: 0.5, y: 0.5 }))
})
it("orienta áreas e usa a unidade da publicação", () => {
    const area = (mode: typeof initialOptions.mode) =>
        evaluateMeasurement(
            { ...initialGrid, unit: "ft", distance: 5 },
            [
                { x: 0, y: 0 },
                { x: 0, y: -140 },
            ],
            { ...initialOptions, mode, width: 5 },
        )
    expect(area("cone").cone?.[13].y).toBeCloseTo(-140)
    expect(area("radius").label).toContain("20 ft")
    expect(area("beam").paths[0].points[0].x).toBe(-35)
    expect(area("area").value).toBe(10)
})
