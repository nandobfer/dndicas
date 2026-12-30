import { describe, expect, it, vi } from "vitest"
import { classicCore } from "@/features/campaigns/engine/classic"
import { rasterVisibility } from "@/features/campaigns/vision/raster"
import type { EngineCore } from "@/features/vtt-engine/contracts"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { fakeExports } from "./fake-wasm"
import { checkFog, fogs, unpacked } from "./fog-vectors"

type Fake = Record<string, (...n: number[]) => number>
const patched = (patch: Record<string, unknown>) => createWasmCore(fakeExports(patch))
const result = expect.objectContaining({ reason: "result" })
const full = () => new Uint8Array(8192).fill(255)

describe("referência congelada da névoa", () => {
    it("o TypeScript responde exatamente o que está nos vetores", () => checkFog(classicCore))
    it("os vetores guardam o que a regra manda", () => {
        const count = (name: string) => unpacked(fogs.discover.find((c) => c.name === name)!.tile).reduce((sum, byte) => sum + byte.toString(2).replace(/0/g, "").length, 0)
        expect(count("ambiente escuro sem luz")).toBe(0)
        expect(count("visão no escuro")).toBeGreaterThan(0)
        expect(count("ambiente claro")).toBeGreaterThan(count("passagem estreita com luz"))
        // Cortado pela borda, o fragmento continua com 256 pontos por linha.
        const tile = unpacked(fogs.discover.find((c) => c.name === "borda parcial nos dois lados")!.tile)
        expect([tile[4], tile[32 + 4], tile[20 * 32]]).toEqual([16, 16, 255])
        const shape = (name: string) => fogs.shape.find((c) => c.name === name)!.tiles
        expect(shape("retângulo ao contrário")).toEqual(shape("retângulo"))
        expect(shape("pontos 255 e 256").map(([key]) => key)).toEqual(["0:0", "0:256", "256:0", "256:256"])
    })
    it("a exploração usa a mesma regra de ambiente do desenho", () => {
        const view = { base: 0, tone: [1, 1, 1], observers: [{ raster: (_x: number, _y: number, _w: number, _h: number, paint: (i: number, d: number) => void) => paint(0, 1) }], lights: [] }
        const seen = (base: number) => rasterVisibility({ ...view, base } as never, [0, 0, 1, 1]).mask[0]
        expect([seen(0), seen(0.2)]).toEqual([0, 1])
    })
})

describe("adaptador da névoa", () => {
    it("entrega o mesmo que a referência, antes e depois de a memória crescer", () => {
        const core = createWasmCore(fakeExports())
        checkFog(core)
        const kept = core.fog.merge(full(), full(), false).tile
        // A resposta é uma cópia: a operação seguinte não a altera.
        core.fog.merge(full(), full(), true)
        expect(kept).toEqual(full())
    })
    it("recusa resposta incompleta, endereço fora da memória e entrada do tamanho errado", () => {
        const { fog } = createWasmCore(fakeExports()),
            rgba = new Uint8ClampedArray(16)
        expect(() => fog.merge(new Uint8Array(3), full(), false)).toThrow(result)
        expect(() => fog.alpha(new Uint8Array(3), 2, 2)).toThrow(result)
        expect(() => fog.discover(new Uint8Array(3), 2, 2)).toThrow(result)
        expect(() => fog.darken(rgba, new Uint8ClampedArray(12))).toThrow(result)
        expect(() => fog.darken(new Uint8ClampedArray(1 << 19), new Uint8ClampedArray(1 << 19))).toThrow(result)
        const runs: Record<string, (core: EngineCore) => unknown> = {
            discover: ({ fog }) => fog.discover(new Uint8Array(4), 2, 2),
            merge: ({ fog }) => fog.merge(full(), full(), false),
            alpha: ({ fog }) => fog.alpha(full(), 2, 2),
            darken: ({ fog }) => fog.darken(rgba, rgba),
            shape: ({ fog }) => fog.shape({ points: [{ x: 5, y: 5 }], radius: 3 }, 300, 300),
        }
        for (const [name, run] of Object.entries(runs)) {
            expect(() => run(patched({ [`meridiano_fog_${name}`]: () => 0 })), name).toThrow(result)
            for (const address of [0, 1 << 30]) expect(() => run(patched({ meridiano_fog_buffer: () => address })), name).toThrow(result)
        }
    })
    it("um ponto opaco fora da máscara autorizada invalida a lembrança inteira", () => {
        // O binário diz que terminou, mas deixa o mapa como entrou.
        const { fog } = patched({ meridiano_fog_darken: () => 1 })
        expect(() => fog.darken(new Uint8ClampedArray(16).fill(255), new Uint8ClampedArray(16))).toThrow(result)
    })
    it("binário anterior, sem névoa, continua servindo à visão; névoa errada reprova no teste curto", () => {
        const old = patched({ meridiano_capability: (code: number) => Number(code < 7), meridiano_fog_shape: undefined })
        expect([old.problem("sight"), old.problem("fog")]).toEqual([null, "capability"])
        const base = fakeExports() as unknown as Fake
        const wrong = createWasmCore({ ...base, meridiano_fog_merge: () => base.meridiano_fog_merge(0) } as unknown as WebAssembly.Exports)
        expect([wrong.problem("fog"), wrong.problem("sight")]).toEqual(["artifact", null])
    })
    it("solta o espaço de trabalho e volta a pedi-lo sozinha", () => {
        const base = fakeExports() as unknown as Fake,
            clear = vi.fn(base.meridiano_fog_clear),
            core = createWasmCore({ ...base, meridiano_fog_clear: clear } as unknown as WebAssembly.Exports)
        clear.mockClear()
        core.fog.release()
        expect(clear).toHaveBeenCalledOnce()
        checkFog(core)
    })
})
