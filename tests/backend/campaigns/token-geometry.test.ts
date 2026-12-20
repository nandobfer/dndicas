import { expect, it } from "vitest"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { gridToWorld, worldToGrid } from "@/features/campaigns/maps/geometry"
import { newToken } from "@/features/campaigns/tokens/schema"
import {
    snapTokenPosition,
    sameDrop,
    hitTestToken,
    tokensInSelection,
    resizeToken,
    rotateToken,
    translateTokenGroup,
    normalizeFraming,
    resolveTokenOrder,
    tokenBounds,
} from "@/features/campaigns/tokens/geometry"
const grid = { ...initialGrid, x: -25, y: 95, rotation: 37 },
    p = { x: 4, y: 7 },
    a = newToken({ kind: "pseudo", name: "A" }, "a", 1, p, 1),
    b = { ...a, id: "b", position: { x: -96, y: 7 }, order: 2 }
it("encaixa com origem e rotação, respeitando ocupação par, ímpar e fracionária", () => {
    for (const [size, x] of [
        [0.5, -1.5],
        [1, -1.5],
        [2, -1],
        [3, -1.5],
        [4, -1],
    ]) {
        const result = snapTokenPosition(grid, gridToWorld(grid, { x: -1.1, y: 2.25 }), { width: size, height: 2 }, false)
        expect(worldToGrid(grid, result).x).toBeCloseTo(x)
        expect(worldToGrid(grid, result).y).toBeCloseTo(2)
    }
    for (const g of [
        { ...grid, enabled: false },
        { ...grid, snap: false },
    ])
        expect(snapTokenPosition(g, p, a.size, false)).toEqual(p)
    expect(snapTokenPosition(grid, p, a.size, true)).toEqual(p)
    const [u, v] = translateTokenGroup([a, b], grid, { x: 12, y: -20 }, false)
    expect(u.position.x - v.position.x).toBeCloseTo(100)
})
it("compara a casa da grade girada e preserva deslocamento livre", () => {
    const dest = snapTokenPosition(grid,p,a.size,false)
    expect(sameDrop(a,grid,dest,false)).toBe(true)
    expect(sameDrop(a,grid,dest,true)).toBe(false)
    expect(sameDrop(a,grid,{...p,x:p.x+1e-12},true)).toBe(true)
})
it("seleciona por forma e ordem e respeita limites rotacionados", () => {
    const box = { ...a, circle: false, size: { width: 2, height: 1 }, rotation: 90 }
    expect(tokenBounds(box, 10).max.y).toBe(17)
    expect(hitTestToken([box], { x: 4, y: 16 }, 10)).toBe(box)
    expect(hitTestToken([a], { x: 9, y: 12 }, 10)).toBeUndefined()
    expect(hitTestToken([a, { ...b, position: p }], p, 10)?.id).toBe("b")
    expect([b, a].sort(resolveTokenOrder)).toEqual([a, b])
    expect(tokensInSelection([a, b], p, { x: -5, y: -5 }, 10)).toEqual([a])
    expect(resizeToken(a, { x: 24, y: 27 }, 10).width).toBe(4)
    expect(rotateToken(a, { x: 5, y: 7 })).toBe(90)
    expect(normalizeFraming({ scale: 2, offsetX: 2, offsetY: -4 })).toEqual({ scale: 2, offsetX: 0.5, offsetY: -0.5 })
})
