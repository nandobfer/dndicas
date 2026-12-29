/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { classicCore } from "@/features/campaigns/engine/classic"
import { LARGE_MAP, MapEngine } from "@/features/campaigns/engine/map"
import { mapUsage, type MapMode, type MapOrigin } from "@/features/campaigns/engine/map-telemetry"
import { TableEngine } from "@/features/campaigns/engine/measurement"
import type { ProgressiveSource } from "@/features/campaigns/maps/map-source"
import type { MapState } from "@/features/campaigns/maps/progressive-loader"
import type { Frame } from "@/features/campaigns/maps/renderer"
import { initialGrid } from "@/features/campaigns/maps/schema"
import type { EngineCore } from "@/features/vtt-engine/contracts"
import { enginePreferences, setEnginePreference } from "@/features/vtt-engine/preferences"
import { EngineRuntime } from "@/features/vtt-engine/runtime"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { fakeExports } from "../../backend/vtt-engine/fake-wasm"

const big = { width: 4096, height: 3000, image: "/a", video: false }
const load = vi.fn<() => Promise<EngineCore>>()
let runtime: EngineRuntime, maps: MapEngine, now: number, hidden: boolean, decode: (() => void)[]
const flush = () => new Promise<void>((next) => setTimeout(next))
beforeEach(() => {
    localStorage.clear()
    setEnginePreference("map", "auto")
    mapUsage.clear()
    now = 1000
    hidden = false
    decode = []
    vi.spyOn(performance, "now").mockImplementation(() => now)
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden)
    vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(() => new Promise((resolve) => decode.push(resolve)))
    load.mockReset().mockImplementation(async () => createWasmCore(fakeExports()))
    runtime = new EngineRuntime({ classic: classicCore, load, preference: (c) => enginePreferences()[c] })
    maps = new MapEngine(runtime)
})
afterEach(() => vi.restoreAllMocks())

function open(file = big, origin: MapOrigin = "table") {
    const states: MapState[] = []
    let source!: ProgressiveSource
    const map = maps.open(file, origin, (state, from) => (states.push(state), (source = from)), vi.fn())
    const paint = (zoom = 0.2) =>
        source.paint({ drawImage: vi.fn() } as never, { camera: { x: 0, y: 0, zoom }, grid: initialGrid, view: { width: 800, height: 600 }, map: file } as unknown as Frame)
    return { map, states, paint }
}
const report = (mode: MapMode, origin: MapOrigin = "table") => mapUsage.snapshot()[origin].modes[mode]
const arrive = async () => {
    decode.shift()!()
    await flush()
}

it("conta cada abertura uma vez, com o tempo até aparecer e até refinar; o zoom não abre outra", async () => {
    const { map, paint } = open()
    expect(mapUsage.snapshot().table.started).toBe(1)
    now += 200
    await arrive()
    paint()
    for (const zoom of [0.3, 0.5, 1]) paint(zoom)
    map.destroy()
    expect(mapUsage.snapshot().table.started).toBe(1)
    expect(report("typescript")).toMatchObject({ opened: 1, completed: 1, cancelled: 0, failed: 0, usable: { count: 1, worst: 200 }, refined: { count: 1, worst: 200 } })
    expect(mapUsage.snapshot().preparation.started).toBe(0)
})
it("fechar antes de aparecer é cancelamento, e não conclusão", () => {
    open(big, "preparation").map.destroy()
    expect(report("typescript", "preparation")).toMatchObject({ opened: 1, completed: 0, cancelled: 1, usable: null, refined: null })
})
it("o tempo com a página oculta fica de fora", async () => {
    const { paint } = open()
    const turn = (to: boolean) => {
        hidden = to
        document.dispatchEvent(new Event("visibilitychange"))
    }
    now += 100
    turn(true)
    now += 60000
    turn(false)
    now += 50
    await arrive()
    paint()
    expect(report("typescript").refined!.worst).toBe(150)
})
it("a abertura é do motor que planejou por último, e a falha do Rust não vira sucesso dele", async () => {
    await runtime.request()
    const fine = open()
    await arrive()
    fine.paint()
    expect(report("rust")).toMatchObject({ completed: 1, recovered: 0 })

    runtime.dispose()
    load.mockImplementation(async () => createWasmCore(fakeExports({ meridiano_map_plan: () => 0 })))
    await runtime.request()
    const broken = open()
    await arrive()
    broken.paint()
    expect(report("rust").completed).toBe(1)
    expect(report("typescript")).toMatchObject({ completed: 1 })
})
it("falha do Rust com o mapa aberto refaz o plano na hora e conta uma recuperação", async () => {
    let broken = false
    const memory = fakeExports() as unknown as Record<string, (...n: number[]) => number>
    load.mockImplementation(async () => createWasmCore({ ...memory, meridiano_map_plan: (...n: number[]) => (broken ? 0 : memory.meridiano_map_plan(...n)) } as never))
    await runtime.request()
    const { paint, states } = open()
    await arrive()
    broken = true
    paint()
    expect(states.at(-1)).toBe("ready")
    expect(report("rust").opened).toBe(0)
    expect(report("typescript")).toMatchObject({ completed: 1, recovered: 1 })
    expect(runtime.snapshot()).toMatchObject({ map: { phase: "failed" }, grid: { phase: "ready" } })
})
it("em Automático, mapa pequeno e vídeo abrem direto e não baixam o Rust; vídeo nem entra na conta", async () => {
    const small = { ...big, width: 1000, height: LARGE_MAP / 1000 - 1 }
    const one = open(small)
    await arrive()
    one.paint()
    open({ ...big, video: true })
    await arrive()
    expect(mapUsage.snapshot().table.started).toBe(1)
    expect(report("direct")).toMatchObject({ opened: 1, completed: 1 })
    expect(load).not.toHaveBeenCalled()

    setEnginePreference("map", "rust")
    const two = open(small)
    await arrive()
    two.paint()
    expect(report("typescript").completed).toBe(1)
    expect(load).toHaveBeenCalledOnce()
    setEnginePreference("map", "classic")
    open()
    await arrive()
    expect(mapUsage.snapshot().table.started).toBe(3)
})
it("guarda o pico das regiões, mesmo depois de refinado", () => {
    const opening = mapUsage.open("table", () => "rust")
    opening.buffers(300)
    opening.buffers(100)
    opening.usable()
    opening.refined()
    expect(report("rust").peak).toBe(300)
    opening.buffers(900)
    expect(report("rust").peak).toBe(900)
})
it("falha ao contar não chega ao carregamento", async () => {
    const { paint, states } = open()
    const off = mapUsage.subscribe(() => {
        throw new Error("coleta")
    })
    await arrive()
    expect(paint).not.toThrow()
    expect(states.at(-1)).toBe("ready")
    off()
})
it("a falha só do mapa não entra na contagem das medições da mesa", async () => {
    const engine = new TableEngine(async () => createWasmCore(fakeExports({ meridiano_map_plan: () => 0 })))
    await engine.runtime.request()
    expect(engine.runtime.snapshot()).toMatchObject({ map: { phase: "failed" }, grid: { phase: "ready" } })
    expect(engine.usage.snapshot()).toMatchObject({ failures: 0, fallbacks: 0 })
})
