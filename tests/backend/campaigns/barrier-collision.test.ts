import { expect, it } from "vitest"
import { corridor } from "./barrier-fixture"
import { resolveBlockingSegments } from "@/features/campaigns/barriers/geometry"
import { validateGroupMovement } from "@/features/campaigns/barriers/collision"
const token = { position: { x: 35, y: 35 }, rotation: 0, size: { width: 1, height: 1 }, circle: true }
const walls = resolveBlockingSegments(corridor()),
    gap = resolveBlockingSegments(corridor(true)),
    end = { x: 140, y: 0 }
it.each([true, false])("varre os trechos, tangências e extremidades, círculo: %s", (circle) => {
    const t = { ...token, circle }
    const valid = (...path: (typeof end)[]) => validateGroupMovement([t], path, 70, walls)
    expect(valid({ x: 100000, y: 0 })).toBe(false)
    expect(valid(end, { x: 0, y: 0 })).toBe(false)
    expect(valid({ x: 35, y: 0 }, { x: 35, y: 130 })).toBe(true)
    expect(valid({ x: 0, y: 141 }, { x: 140, y: 141 }, end)).toBe(true)
    expect(valid({ x: 140, y: 210 })).toBe(false)
    expect(validateGroupMovement([t], [end], 70, gap)).toBe(true)
    expect(validateGroupMovement([t, { ...t, size: { width: 2, height: 2 } }], [end], 70, gap)).toBe(false)
    expect(validateGroupMovement([{ ...t, position: { x: 35, y: 36 } }], [end], 70, gap)).toBe(false)
    expect(validateGroupMovement([{ ...t, rotation: 90, size: { width: 2, height: 1 } }], [end], 70, gap)).toBe(false)
    expect(validateGroupMovement([{ ...t, position: { x: 100, y: 35 } }], [{ x: -40, y: 0 }], 70, walls)).toBe(true)
    expect(validateGroupMovement([{ ...t, position: { x: 100, y: 35 } }], [end], 70, walls)).toBe(false)
})
it("filtra paredes distantes em uma cena densa", () => {
    const segments = Array.from({ length: 2000 }, (_, i) => ({ a: { x: i + 2000, y: 0 }, b: { x: i + 2000, y: 90 } }))
    const start = performance.now()
    expect(validateGroupMovement([token], Array(900).fill(end), 70, segments)).toBe(true)
    console.info("2000 paredes × 900 passos (ms)", performance.now() - start)
})
