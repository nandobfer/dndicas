/** @vitest-environment happy-dom */
import { afterEach, it, expect, vi } from "vitest"
import { initialGrid } from "@/features/campaigns/maps/schema"
import type { TableSession } from "@/features/campaigns/table/realtime/session"
import { api } from "@/lib/api"
import { memoryLayer, region } from "@/features/campaigns/exploration/renderer"
vi.mock("@/lib/api", () => ({ api: { get: vi.fn() } }))
it("limita os fragmentos à câmera e aumenta o detalhe ao aproximar", () => {
    const parts = { "0:0": 1, "4096:0": 1 },
        view = { width: 400, height: 300 }
    expect(region({ view, camera: { x: 0, y: 0, zoom: 0.2 } }, parts)).toEqual({ keys: ["0:0"], scale: 4 })
    expect(region({ view, camera: { x: -4096, y: 0, zoom: 1 } }, parts)).toEqual({ keys: ["4096:0"], scale: 1 })
})

afterEach(() => vi.restoreAllMocks())
it("diz quais blocos da cobertura mudaram, e só eles: os que chegaram, os trocados e os que voltaram a ser cobertos", async () => {
    const ctx = new Proxy({} as Record<string, unknown>, {
        get: (state, key: string) => (key === "getImageData" ? () => ({ data: new Uint8ClampedArray(4) }) : key in state ? state[key] : () => {}),
    }) as unknown as CanvasRenderingContext2D
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as never)
    vi.spyOn(HTMLImageElement.prototype, "decode").mockResolvedValue()
    vi.mocked(api.get).mockImplementation(async (_url, options) => ({
        data: { data: Object.fromEntries((options!.params.keys as string).split(",").map((key) => [key, ""])) },
    }))
    const paint = vi.fn(),
        layer = memoryLayer({ ready: true, version: 1, base: "/table" } as TableSession, paint, { width: 512, height: 300 }, () => new Image()),
        painted = new Map<string, HTMLCanvasElement>(),
        frame = { camera: { x: 0, y: 0, zoom: 1 }, view: { width: 800, height: 600 }, map: { width: 512, height: 300 }, grid: initialGrid, tool: "move" as const, pointer: { x: 0, y: 0 }, free: false, selected: false },
        draw = () => layer.draw(ctx, frame, painted),
        arrive = async () => {
            paint.mockClear()
            expect(draw()).toEqual([])
            await vi.waitFor(() => expect(paint).toHaveBeenCalled())
        }
    layer.update({ scope: "a", revision: 1, parts: { "0:0": 1, "256:0": 1 } })
    await arrive()
    expect(draw()).toEqual([[0, 0, 256, 256], [256, 0, 256, 256]])
    expect(draw()).toEqual([])
    layer.update({ scope: "a", revision: 2, parts: { "0:0": 2, "256:0": 1 } })
    await arrive()
    // Um bloco trocado aparece coberto e pintado de novo.
    expect(new Set(draw().map(String))).toEqual(new Set(["0,0,256,256"]))
    layer.update({ scope: "a", revision: 3, parts: { "0:0": 2 } })
    expect(draw()).toEqual([[256, 0, 256, 256]])
    // Outra perspectiva: nada da anterior fica.
    layer.update(undefined, "outro")
    expect(draw()).toEqual([[0, 0, 256, 256]])
    expect(painted.size).toBe(0)
    layer.destroy()
})
