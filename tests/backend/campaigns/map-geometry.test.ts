import { it, expect } from "vitest"
import * as geo from "@/features/campaigns/maps/geometry"
import { initialGrid as base, gridSchema } from "@/features/campaigns/maps/schema"
const m = { width: 4096, height: 4096 },
    c = geo.fitToViewport({ width: 780, height: 500 }, m)
it.each([-45, 0, 3.21, 90])("preserva mundo e encaixe a %s graus", (rotation) => {
    const g = { ...base, x: -12.3, y: 2.5, size: 63.837, rotation },
        p = geo.gridToWorld(g, { x: -2, y: 61.5 })
    expect(geo.cellAtPoint(g, p)).toEqual({ x: -2, y: 61 })
    const screen = geo.worldToScreen(c, p),
        back = geo.screenToWorld(geo.zoomAtPoint(c, screen, 2), screen)
    expect(back.x).toBeCloseTo(p.x, 9)
    expect(back.y).toBeCloseTo(p.y, 9)
    expect(geo.worldToGrid(g, geo.snapToGrid(g, p)).x).toBeCloseTo(-1.5)
    expect(geo.snapToGrid(g, p, true)).toBe(p)
    expect(geo.snapToGrid({ ...g, enabled: false }, p)).toBe(p)
})
it("refina a escala no trilho distante sem arredondar", () => {
    const list = geo.handles(base, m, c),
        h = list[2]
    expect(geo.hitTest(list, h.at)).toBe(h)
    expect(geo.calibrateFromAnchors(base, h, { x: 0.37 * h.count * c.zoom, y: 0 }, c).size).toBeCloseTo(70.37, 10)
    expect(gridSchema.safeParse({ ...base, size: Infinity }).success).toBe(false)
})
it("mede diagonais e distingue fronteiras", () => {
    const p = { x: 140, y: 140 }
    expect(geo.distanceInGrid(base, base, p)).toBe(3)
    expect(geo.distanceInGrid({ ...base, diagonal: "alternating" }, base, p)).toBe(4.5)
    expect(geo.distanceInGrid({ ...base, diagonal: "euclidean" }, base, p)).toBeCloseTo(Math.sqrt(18))
    expect(geo.cellAtPoint(base, { x: -0.00001, y: 0 })).toEqual({ x: -1, y: 0 })
})
it.each([-1.75, 2.125])("calibra referências impressas a %s graus e reabre sem desvio nas quatro extremidades", (rotation) => {
    const target = { ...base, x: 18.17, y: 24.137, rotation, size: 69.95734 }
    const start = geo.handles(base, m, c)
    expect(geo.hitTest(geo.handles({ ...base, size: 0.1 }, m, c), start[0].at)?.kind).toBe("origin")
    const moved = geo.calibrateFromAnchors(base, start[0], geo.add(geo.worldToScreen(c, target), start[0].at, -1), c)
    const h = geo.handles(moved, m, c).find((h) => h.kind === "rotate")!
    const rotated = geo.calibrateFromAnchors(moved, h, geo.add(geo.handles(target, m, c).at(-1)!.at, h.at, -1), c)
    const handles = geo.handles(rotated, m, c)
    for (const axis of ["x", "y"]) expect(handles.some((h) => h.kind === axis && h.count > 50)).toBe(true)
    const far = handles.find((h) => h.kind === "x" && h.count > 50)!
    const expected = geo.gridToWorld(target, { x: far.count, y: 0 })
    const result = geo.calibrateFromAnchors(rotated, far, geo.add(geo.worldToScreen(c, expected), far.at, -1), c)
    const reopened = gridSchema.parse(JSON.parse(JSON.stringify(result)))
    const other = geo.fitToViewport({ width: 320, height: 630 }, m)
    for (const x of [0, 56])
        for (const y of [0, 56]) {
            const p = geo.gridToWorld(target, { x, y })
            const actual = geo.screenToWorld(other, geo.worldToScreen(other, geo.gridToWorld(reopened, { x, y })))
            expect(Math.hypot(p.x - actual.x, p.y - actual.y)).toBeLessThan(0.000001)
        }
})
it.each([
    { width: 1920, height: 1080 },
    { width: 390, height: 844 },
    { width: 844, height: 390 },
])("preencher a tela cobre a área toda, centraliza e mantém a proporção: %o", (view) => {
    const map = { width: 3000, height: 2000 }
    const camera = geo.coverViewport(view, map)
    const start = geo.worldToScreen(camera, { x: 0, y: 0 }),
        end = geo.worldToScreen(camera, { x: map.width, y: map.height })
    expect(start.x).toBeLessThanOrEqual(1e-9)
    expect(start.y).toBeLessThanOrEqual(1e-9)
    expect(end.x).toBeGreaterThanOrEqual(view.width - 1e-9)
    expect(end.y).toBeGreaterThanOrEqual(view.height - 1e-9)
    // Sem ampliar além do necessário: um dos lados encosta exatamente na tela, e a sobra é igual dos dois lados.
    expect(Math.min(end.x - start.x - view.width, end.y - start.y - view.height)).toBeCloseTo(0, 6)
    expect(start.x + end.x).toBeCloseTo(view.width, 6)
    expect(start.y + end.y).toBeCloseTo(view.height, 6)
    expect((end.x - start.x) / (end.y - start.y)).toBeCloseTo(1.5, 6)
})
