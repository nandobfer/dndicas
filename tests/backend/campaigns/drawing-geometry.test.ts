import { it, expect } from "vitest"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { initialOptions } from "@/features/campaigns/tools/measurements"
import {
    newShape,
    shapeWorldPoints,
    shapeBounds,
    resizeAnchor,
    transformDrag,
    translateShape,
    hitTestShape,
    hitTestDrawing,
    scaleShape,
    simplifyStroke,
} from "@/features/campaigns/drawings/geometry"
const a = { x: 0, y: 0 },
    b = { x: 30, y: 30 }
it.each(["radius", "cone", "area", "beam"] as const)("seleciona %s fixado sobre o desenho de fundo", (mode) => {
    const grid = { ...initialGrid, distance: 1, size: 100 }
    const options = { ...initialOptions, mode, range: 1, width: 1 }
    const shape = newShape("measure", [a, { x: 100, y: 0 }], { options })!
    const point = mode === "radius" ? { x: 0, y: -100 } : { x: 75, y: 30 }
    const front = { id: "m", author: "p", revision: 1, shape }
    const back = { ...front, id: "b", shape: newShape("line", [a, point])! }
    expect(hitTestDrawing([back, front], point, 1, grid)).toBe(front)
    expect(hitTestShape(shape, { x: 0, y: -110 }, 1, grid)).toBe(false)
    if (mode === "radius") expect(hitTestShape(shape, point, 1, { ...grid, size: 50 })).toBe(false)
})
it("rejeita degenerados, conteúdo excessivo e coordenadas inválidas", () => {
    expect(newShape("pen", [a, a])).toBeNull()
    expect(newShape("note", [a], {}, "x".repeat(2001))).toBeNull()
    expect(newShape("line", [a, { x: NaN, y: 0 }])).toBeNull()
    expect(simplifyStroke([a, { x: 10, y: 10 }, b])).toEqual([a, b])
})
it("transforma e seleciona a forma mantendo o original", () => {
    const s = newShape("rect", [a, b], { fill: true })!,
        m = translateShape(scaleShape(s, 2), { x: 100, y: 100 })
    expect(hitTestShape(m, { x: 130, y: 135 })).toBe(true)
    expect(hitTestShape(s, { x: 130, y: 135 })).toBe(false)
    expect(shapeWorldPoints(s)).toEqual([a, { x: 30, y: 0 }, b, { x: 0, y: 30 }])
    expect(shapeBounds({ ...s, rotation: 45 }).max.y).toBeCloseTo(15 + 15 * Math.SQRT2)
    expect(transformDrag(s, b, { x: 60, y: 60 }, resizeAnchor(s, b, 3)).points).toEqual([a, { x: 60, y: 60 }])
    expect(hitTestShape(newShape("text", [a], {}, "abc")!, { x: 200, y: 10 })).toBe(false)
})
