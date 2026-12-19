import { it, expect } from "vitest"
import {
    newShape,
    shapeWorldPoints,
    shapeBounds,
    resizeAnchor,
    transformDrag,
    translateShape,
    hitTestShape,
    scaleShape,
    simplifyStroke,
} from "@/features/campaigns/drawings/geometry"
const a = { x: 0, y: 0 },
    b = { x: 30, y: 30 }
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
