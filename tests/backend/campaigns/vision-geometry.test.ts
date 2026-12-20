import { it, expect } from "vitest"
import { field, ray } from "@/features/campaigns/vision/geometry"
import { spatialIndex } from "@/features/campaigns/barriers/collision"
import { resolveBlockingSegments } from "@/features/campaigns/barriers/geometry"
import { corridor } from "./barrier-fixture"
const origin = { x: 35, y: 35 }
it("inclui borda do cone e limita alcance sem depender da câmera", () => {
    const f = field(origin, 50, 90, 90, spatialIndex([]))
    expect(f.distance({ x: 35, y: 85 })).toBe(50)
    expect(f.distance({ x: 35, y: 86 })).toBe(Infinity)
    expect(f.distance({ x: 45, y: 45 })).toBeCloseTo(Math.sqrt(200))
    expect(f.distance({ x: 46, y: 45 })).toBe(Infinity)
    expect(f.polygon()[0]).toEqual(origin)
})
it("trata segmentos paralelos, colineares e tangência na extremidade", () => {
    const a = { x: 45, y: 35 },
        b = { x: 75, y: 35 }
    expect(ray(origin, 1, 0, { a, b })).toBe(10)
    expect(ray({ x: 35, y: 34 }, 1, 0, { a, b })).toBe(Infinity)
    expect(ray(origin, 1, 0, { a, b: { x: 45, y: 36 } })).toBe(10)
})
it.each([false, true])("a porta secreta obedece à abertura (%s)", (open) => {
    const g = corridor(open, true),
        at = { x: 160, y: 35 }
    const test = () => field(origin, 200, 0, 360, spatialIndex(resolveBlockingSegments(g))).distance(at)
    expect(test()).toBe(open ? 125 : Infinity)
    g.doors[0].locked = true
    expect(test()).toBe(Infinity)
})
it("recorte por linha nunca revela um pixel bloqueado pelo teste de raios", () => {
    for (let i = 0; i < 24; i++) {
        const s = { a: { x: 20 + i, y: 10 }, b: { x: 50 - i, y: 52 } },
            f = field(origin, 37, i * 15, 230, spatialIndex([s]))
        const pixels = new Set<number>()
        f.raster(4, 6, 60, 60, (k) => pixels.add(k))
        const unexpected = [...pixels].filter((k) => f.distance({ x: 4.5 + (k % 60), y: 6.5 + Math.floor(k / 60) }) === Infinity)
        expect(unexpected).toEqual([])
        if (i === 15)
            expect(pixels.size).toBe(0) // observador sobre a parede
        else expect(pixels.size).toBeGreaterThan(0)
    }
})
