import { expect, it } from "vitest"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { add, gridToWorld, rotate, worldToGrid } from "@/features/campaigns/maps/geometry"
import { command, newToken } from "@/features/campaigns/tokens/schema"
import {
    snapTokenPosition,
    sameDrop,
    hitTestToken,
    tokensInSelection,
    resizeToken,
    rotateToken,
    resizeHandle,
    snapTokenSide,
    transformLabel,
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
    expect(rotateToken(a, { x: 5, y: 7 })).toBe(90)
    expect(normalizeFraming({ scale: 2, offsetX: 2, offsetY: -4 })).toEqual({ scale: 2, offsetX: 0.5, offsetY: -0.5 })
})
const cells = { ...initialGrid, size: 10 },
    square = { ...a, circle: false, position: { x: 5, y: 5 } }
it("encaixa o lado da alça em ½ abaixo de 1 e em células inteiras a partir de 1", () => {
    for (const [raw, side] of [
        [0.3, 0.5],
        [0.74, 0.5],
        [0.8, 1],
        [1.4, 1],
        [2.4, 2],
        [2.6, 3],
        [-5, 0.5],
        [500, 100],
    ])
        expect(snapTokenSide(raw)).toBe(side)
})
it("redimensiona o retângulo por eixo com encaixe e mantém o canto oposto parado", () => {
    const handle = resizeHandle(square, 10),
        p = { x: handle.x + 14, y: handle.y + 3 }
    expect(resizeToken(square, p, cells, handle)).toEqual({ size: { width: 2, height: 1 }, position: { x: 10, y: 5 } })
    // Shift, grade sem encaixe ou desligada: passos de 0,1 com o canto oposto exatamente no lugar.
    for (const [g, free] of [
        [cells, true],
        [{ ...cells, snap: false }, false],
        [{ ...cells, enabled: false }, false],
    ] as const) {
        const { size, position } = resizeToken(square, p, g, handle, free)
        expect(size).toEqual({ width: 2.4, height: 1.3 })
        expect(position.x - size.width * 5).toBeCloseTo(0)
        expect(position.y - size.height * 5).toBeCloseTo(0)
    }
    const small = resizeToken(square, { x: handle.x - 7, y: handle.y - 7 }, cells, handle)
    expect(small.size).toEqual({ width: 0.5, height: 0.5 })
    expect(small.position).toEqual(snapTokenPosition(cells, { x: 2.5, y: 2.5 }, small.size, false))
})
it("mantém largura e altura iguais no token redondo", () => {
    const round = { ...square, circle: true },
        handle = resizeHandle(round, 10),
        p = { x: handle.x + 14, y: handle.y + 3 }
    expect(resizeToken(round, p, cells, handle).size).toEqual({ width: 2, height: 2 })
    expect(resizeToken(round, p, cells, handle, true).size).toEqual({ width: 2.4, height: 2.4 })
    // Redondo gravado 2 × 1 pelo inspetor: a alça volta a um único lado.
    for (const size of [
        { width: 2, height: 1 },
        { width: 1, height: 2 },
    ]) {
        const uneven = { ...round, size },
            corner = resizeHandle(uneven, 10)
        for (const free of [false, true])
            expect(resizeToken(uneven, { x: corner.x + 10, y: corner.y + 10 }, cells, corner, free).size).toEqual({ width: 3, height: 3 })
    }
})
it("põe o centro no encaixe do novo tamanho em grade e token girados", () => {
    const t = { ...a, circle: false, rotation: 30, position: { x: 33, y: -41 } },
        s = grid.size,
        handle = resizeHandle(t, s),
        corner = add(t.position, rotate({ x: s / 2, y: s / 2 }, 30), -1)
    for (const side of [0.5, 1, 2, 3]) {
        const p = add(handle, rotate({ x: (side - 1) * s, y: (side - 1) * s }, 30))
        const free = resizeToken(t, p, grid, handle, true)
        expect(free.size).toEqual({ width: side, height: side })
        const fixed = add(free.position, rotate({ x: (side * s) / 2, y: (side * s) / 2 }, 30), -1)
        expect(fixed.x).toBeCloseTo(corner.x)
        expect(fixed.y).toBeCloseTo(corner.y)
        const snapped = resizeToken(t, p, grid, handle)
        expect(snapped.size).toEqual(free.size)
        expect(snapped.position).toEqual(snapTokenPosition(grid, free.position, free.size, false))
    }
})
it("gira em passos de 15° sem Shift e livre com Shift", () => {
    const at = (deg: number) => {
        const r = ((deg - 90) * Math.PI) / 180
        return { x: p.x + Math.cos(r) * 10, y: p.y + Math.sin(r) * 10 }
    }
    expect(rotateToken(a, at(37))).toBeCloseTo(37)
    expect(rotateToken(a, at(37), false)).toBe(30)
    expect(rotateToken(a, at(38), false)).toBe(45)
    expect(rotateToken(a, at(355), false)).toBe(0)
    expect(rotateToken(a, at(200), false) % 15).toBe(0)
})
it("formata o valor junto do cursor", () => {
    expect(transformLabel({ rotation: 45 })).toBe("45°")
    expect(transformLabel({ size: { width: 2, height: 2 } })).toBe("2 × 2")
    expect(transformLabel({ size: { width: 0.5, height: 0.5 } })).toBe("½ × ½")
    expect(transformLabel({ size: { width: 1.3, height: 2 } })).toBe("1,3 × 2")
})
it("aceita posição na edição só com um único alvo", () => {
    const ref = { id: "a".repeat(24), revision: 1 },
        patch = { size: { width: 2, height: 2 }, position: { x: 1, y: 2 } }
    expect(command.safeParse({ action: "edit", targets: [ref], patch }).success).toBe(true)
    expect(command.safeParse({ action: "edit", targets: [ref, { id: "b".repeat(24), revision: 1 }], patch }).success).toBe(false)
    expect(command.safeParse({ action: "edit", targets: [ref, { id: "b".repeat(24), revision: 1 }], patch: { size: patch.size } }).success).toBe(true)
})
