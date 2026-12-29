import { describe, expect, it } from "vitest"
import { classicCore } from "@/features/campaigns/engine/classic"
import { TableEngine } from "@/features/campaigns/engine/measurement"
import { createProjector } from "@/features/campaigns/maps/geometry"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { checkVectors, vectors } from "./vectors"

describe("referência congelada da grade e da régua", () => {
    it("o TypeScript responde exatamente o que está nos vetores", () => checkVectors(classicCore))

    it("os vetores cobrem rotação, deslocamento, regras de diagonal, unidades e trajetória no limite", () => {
        const grids = vectors.cases.map((c) => c.grid)
        expect(new Set(grids.map((g) => g.diagonal))).toEqual(new Set(["simple", "alternating", "euclidean"]))
        expect(new Set(grids.map((g) => g.unit))).toEqual(new Set(["m", "ft"]))
        expect([Math.min(...grids.map((g) => g.rotation)), Math.max(...grids.map((g) => g.rotation))]).toEqual([-360, 360])
        expect(grids.some((g) => !g.enabled)).toBe(true)
        expect(vectors.cases[0].paths.some((p) => p.points.length === 128)).toBe(true)
        expect(vectors.zooms).toEqual([0.001, 0.05, 1, 16, 64])
    })
})

it("tamanho em CSS e densidade da tela não mudam o ponto encaixado", () => {
    const engine = new TableEngine(() => new Promise(() => {})),
        grid = { ...initialGrid, rotation: 32, x: 37, y: -49 },
        camera = { x: 10, y: 20, zoom: 0.8 },
        css = { width: 800, height: 600 }
    const at = [1, 1.5, 3].map((dpr) => {
        const rect = { left: 5, top: 7, width: 400 * dpr, height: 300 * dpr },
            world = createProjector({ rect, css, resolution: { width: 800 * dpr, height: 600 * dpr } }, camera).toWorld({ x: 5 + 123 * dpr, y: 7 + 77 * dpr })
        return engine.snap(grid, world, "center", camera.zoom)
    })
    for (const p of at) {
        expect(p.x).toBeCloseTo(at[0].x, 9)
        expect(p.y).toBeCloseTo(at[0].y, 9)
    }
})
