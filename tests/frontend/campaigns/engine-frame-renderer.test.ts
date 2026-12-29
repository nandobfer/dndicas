/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { TableEngine } from "@/features/campaigns/engine/measurement"
import { stage } from "@/features/campaigns/engine/frame-profiler"
import { everything } from "@/features/campaigns/maps/invalidation"
import { createRenderer, type Frame } from "@/features/campaigns/maps/renderer"
import { initialGrid } from "@/features/campaigns/maps/schema"
import type { EngineCore } from "@/features/vtt-engine/contracts"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { fakeExports } from "../../backend/vtt-engine/fake-wasm"
import { pixelCanvas } from "./pixel-canvas"

let clock = 0,
    engine: TableEngine,
    leave: () => void
const view: Frame = {
    camera: { x: 0, y: 0, zoom: 1 },
    grid: { ...initialGrid, enabled: false },
    tool: "move",
    pointer: { x: 0, y: 0 },
    free: false,
    selected: false,
    view: { width: 24, height: 16 },
    map: { width: 24, height: 16 },
}
beforeEach(() => {
    localStorage.clear()
    vi.stubGlobal("devicePixelRatio", 1)
    clock = 1000
    vi.spyOn(performance, "now").mockImplementation(() => clock)
    engine = new TableEngine(async (): Promise<EngineCore> => createWasmCore(fakeExports()))
    leave = engine.enter()
})
afterEach(() => {
    leave()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})
/** Uma mesa em que cada camada gasta um tempo conhecido. */
function table(measured: boolean) {
    const front = pixelCanvas(),
        back = pixelCanvas(),
        order: string[] = [],
        renderer = createRenderer(front.canvas, { back: back.canvas, compose: measured ? engine.compose : undefined }),
        layer = (slot: Parameters<typeof renderer.register>[0], ms: number, color: string, x: number) =>
            renderer.register(
                slot,
                (ctx) => {
                    order.push(slot)
                    clock += ms
                    ctx.fillStyle = color
                    ctx.fillRect(x, 0, 6, 6)
                },
                () => {
                    clock += 0.5
                    return {}
                },
            )
    layer("terrain", 2, "terra", 0)
    layer("vision", 5, "luz", 3)
    layer("tokens", 3, "peça", 6)
    layer("tools", 1, "traço", 9)
    renderer.register("mask", (ctx) => {
        clock += 4
        stage("sight", () => void (clock += 6))
        ctx.fillStyle = "véu"
        ctx.fillRect(12, 0, 6, 6)
    })
    return { renderer, order, pixels: () => [back.pixels(), front.pixels()] }
}

it("cada camada paga pela própria etapa, na descrição e na pintura", () => {
    table(true).renderer.draw(view, everything(), clock - 7)
    const [{ costs, draws, waits }] = engine.samples.snapshot().groups
    expect(Object.fromEntries(costs.map(({ stage, stats }) => [stage, stats.total]))).toMatchObject({ map: 2.5, light: 5.5, tokens: 3.5, drawings: 1.5, fog: 4, sight: 6 })
    expect(costs.reduce((sum, { stats }) => sum + stats.total, 0)).toBeCloseTo(draws.total)
    expect(waits.median).toBe(7)
})
it("medir não muda pixels, ordem das camadas nem a quantidade de desenhos", () => {
    const plain = table(false),
        measured = table(true)
    plain.renderer.draw(view)
    measured.renderer.draw(view)
    expect(measured.pixels()).toEqual(plain.pixels())
    expect(measured.order).toEqual(plain.order)
})
it("falha da medição não para o desenho nem os outros sinais do quadro", () => {
    vi.spyOn(engine.samples, "frame").mockImplementation(() => {
        throw new Error("amostra")
    })
    const { renderer, pixels } = table(true),
        plain = table(false)
    renderer.draw(view)
    plain.renderer.draw(view)
    expect(pixels()).toEqual(plain.pixels())
    expect(engine.samples.snapshot()).toMatchObject({ groups: [], dropped: 1 })
    expect(engine.composeUsage.snapshot().classic.frames?.count).toBe(1)
})
it("erro de uma camada chega a quem desenha, e o quadro entra como perdido", () => {
    const { renderer } = table(true),
        failure = new Error("camada")
    const off = renderer.register("self", () => {
        throw failure
    })
    expect(() => renderer.draw(view)).toThrow(failure)
    expect(engine.samples.snapshot()).toMatchObject({ groups: [], dropped: 1 })
    off()
    renderer.draw(view)
    expect(engine.samples.snapshot().groups[0].frames).toBe(1)
})
it("quadro sem medidor aberto, como o da Preparação, não entra na amostra", () => {
    table(false).renderer.draw(view)
    expect(engine.samples.snapshot()).toMatchObject({ groups: [], dropped: 0 })
})
