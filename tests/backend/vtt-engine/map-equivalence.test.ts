import { describe, expect, it } from "vitest"
import { classicCore } from "@/features/campaigns/engine/classic"
import { planRegions } from "@/features/campaigns/maps/regions"
import { MAP_BLOCK, MAX_MAP_REGIONS, type EngineFailure, type MapView } from "@/features/vtt-engine/contracts"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { fakeExports } from "./fake-wasm"
import { checkMapVectors, mapVectors } from "./vectors"

const view: MapView = { width: 6000, height: 4000, x: 0, y: 0, zoom: 0.4, viewWidth: 1000, viewHeight: 800, density: 1 }
const reasonOf = (run: () => unknown) => {
    try {
        run()
    } catch (error) {
        return (error as EngineFailure).reason
    }
}

describe("referência das regiões do mapa", () => {
    it("o TypeScript responde exatamente o que está nos vetores", () => checkMapVectors(classicCore))
    it("o adaptador lê do buffer o mesmo plano", () => checkMapVectors(createWasmCore(fakeExports())))
    it("os vetores cobrem todos os níveis, bordas parciais, mapa fora da tela e o limite de envio", () => {
        expect(new Set(mapVectors.map((v) => v.level)).size).toBeGreaterThan(3)
        expect(mapVectors.some((v) => !v.visible)).toBe(true)
        expect(mapVectors.some((v) => v.regions.some(([, , , , w]) => w % 2 === 1))).toBe(true)
        expect(mapVectors.some((v) => v.view.width === 8192)).toBe(true)
        expect(mapVectors.every((v) => v.regions.length <= MAX_MAP_REGIONS)).toBe(true)
    })
    it("cobre toda a área visível, sem fresta nem sobreposição, em qualquer zoom", () => {
        for (let zoom = 0.02; zoom < 4; zoom *= 1.17)
            for (const [x, y] of [[0, 0], [-333.3, 41.7], [250, -120]]) {
                const { regions, visible, level } = planRegions({ ...view, width: 4097, height: 3001, x, y, zoom }, null),
                    seen = regions.slice(0, visible)
                if (!visible) continue
                const left = Math.min(...seen.map((r) => r.x)),
                    top = Math.min(...seen.map((r) => r.y)),
                    right = Math.max(...seen.map((r) => r.x + r.width)),
                    bottom = Math.max(...seen.map((r) => r.y + r.height))
                expect(seen.reduce((sum, r) => sum + r.width * r.height, 0)).toBe((right - left) * (bottom - top))
                expect(left).toBeLessThanOrEqual(Math.max(0, -x / zoom))
                expect(right).toBeGreaterThanOrEqual(Math.min(4097, (1000 - x) / zoom))
                expect(bottom).toBeGreaterThanOrEqual(Math.min(3001, (800 - y) / zoom))
                // A resolução guardada nunca é menor que a da tela.
                if (level) expect(0.5 ** level).toBeGreaterThanOrEqual(zoom)
            }
    })
    it("a densidade muda o nível, e nunca a posição do mapa", () => {
        const sharp = planRegions({ ...view, density: 2 }, null),
            soft = planRegions({ ...view, density: 0.5 }, null)
        expect([sharp.level, soft.level]).toEqual([0, 2])
        for (const { level, regions } of [sharp, soft]) for (const r of regions) expect([r.x, r.y]).toEqual([r.col * MAP_BLOCK * 2 ** level, r.row * MAP_BLOCK * 2 ** level])
    })
    it("zoom que oscila na fronteira não alterna de nível", () => {
        let level: number | null = null
        const seen = [0.26, 0.249, 0.251, 0.248, 0.252].map((zoom) => (level = planRegions({ ...view, zoom }, level).level))
        expect(seen).toEqual([1, 1, 1, 1, 1])
        expect(planRegions({ ...view, zoom: 0.19 }, level).level).toBe(2)
    })
    it.each([{ width: 0 }, { height: -1 }, { width: 1e9 }, { zoom: NaN }, { x: Infinity }, { viewWidth: 0 }, { density: NaN }])("recusa %o nos dois motores", (bad) => {
        for (const core of [classicCore, createWasmCore(fakeExports({ meridiano_map_plan: () => 0 }))]) expect(reasonOf(() => core.map.plan({ ...view, ...bad }, null))).toBe("result")
    })
    it("plano fora do mapa vindo do binário é recusado inteiro", () => {
        const answer = (...values: number[]) => {
            const exports = fakeExports() as unknown as { memory: WebAssembly.Memory; meridiano_buffer: () => number }
            const buffer = new Float64Array(exports.memory.buffer, exports.meridiano_buffer(), 1024)
            return createWasmCore({ ...exports, meridiano_map_plan: () => (buffer.set(values), 1) } as never)
        }
        for (const values of [[1, 1, 300], [1, 3, 2], [0.5, 0, 0], [1, 1, 1, 0, 0, 0, 0, 9999, 1024], [1, 1, 1, 1, 0, 0, 0, 1024, 1024], [NaN, 0, 0]])
            expect(reasonOf(() => answer(...values).map.plan(view, null))).toBe("result")
    })
})
