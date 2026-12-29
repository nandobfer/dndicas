/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Graph } from "@/features/campaigns/barriers/schema"
import type { Control } from "@/features/campaigns/components/maps/MapViewport"
import { COMPARE_MS } from "@/features/campaigns/engine/light"
import { TableEngine } from "@/features/campaigns/engine/measurement"
import type { Frame } from "@/features/campaigns/maps/renderer"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { newToken, type View } from "@/features/campaigns/tokens/schema"
import { mountVision } from "@/features/campaigns/vision/renderer"
import { daylight, type Ambient, type Light } from "@/features/campaigns/vision/schema"
import type { EngineCore, LightRect } from "@/features/vtt-engine/contracts"
import { setEnginePreference } from "@/features/vtt-engine/preferences"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { fakeExports } from "../../backend/vtt-engine/fake-wasm"

const grid = { ...initialGrid, size: 50, distance: 5 }
const torch: Light = { enabled: true, bright: 5, dim: 5, angle: 360, direction: 0, intensity: 1, color: "#ffbb66" }
const dark: Ambient = { ...daylight, level: "dark" }
const token = (x: number, light: Light = torch, id = "1"): View =>
    ({ ...newToken({ kind: "pseudo", name: "Tocha" }, id, 1, { x, y: 128 }, 0), light, color: "#ffffff", canMove: true, canFrame: false })
/** Parede vertical com uma porta no meio. */
const graph = (x: number, { open = false, ambient = dark, ...kind }: { open?: boolean; ambient?: Ambient; seeThrough?: boolean; void?: boolean } = {}) =>
    ({
        enabled: true,
        ambient,
        vertices: [{ id: "a", x, y: 0, revision: 0 }, { id: "b", x, y: 256, revision: 0 }],
        walls: [{ id: "w", a: "a", b: "b", revision: 0, ...kind }],
        doors: [{ id: "d", wall: "w", start: 0.4, end: 0.6, open, locked: false, secret: false, revision: 0 }],
    }) as unknown as Graph

type Call = { target: string; name: string; args: unknown[]; mode: string }
let calls: Call[], engine: TableEngine, leave: () => void, clock: number, core: EngineCore
function context(target: string) {
    const state: Record<string, unknown> = { globalCompositeOperation: "source-over" }
    return new Proxy(state, {
        get: (_, key: string) => (key in state ? state[key] : (...args: unknown[]) => void calls.push({ target, name: key, args, mode: String(state.globalCompositeOperation) })),
        set: (_, key: string, value) => ((state[key] = value), true),
    }) as unknown as CanvasRenderingContext2D
}
/** Registra os recortes pedidos e pode errar de propósito. */
let asked: LightRect[], fail: null | "trap" | "wrong"
function build() {
    const real = createWasmCore(fakeExports()),
        prepare = real.light.prepare
    return {
        ...real,
        light: {
            prepare: (walls) => {
                const field = prepare(walls)
                return {
                    ...field,
                    master: (lamps, tone, rect, step) => {
                        if (fail === "trap") throw new Error("trap")
                        const tile = field.master(lamps, tone, rect, step)
                        if (fail === "wrong") tile.data.forEach((value, i) => i % 4 || (tile.data[i] = value ^ 1))
                        else asked.push(rect)
                        return tile
                    },
                }
            },
        },
    } satisfies EngineCore
}
beforeEach(() => {
    calls = []
    asked = []
    fail = null
    clock = 0
    localStorage.clear()
    setEnginePreference("light", "auto")
    vi.spyOn(performance, "now").mockImplementation(() => clock)
    vi.stubGlobal("ImageData", class {
        constructor(public data: Uint8ClampedArray, public width: number, public height: number) {}
    })
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => context("luz")) as never)
    core = build()
    engine = new TableEngine(async () => core)
    leave = engine.enter()
})
afterEach(() => {
    leave()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})
function mount(first: Graph, items: View[], width = 1024) {
    let draw!: (ctx: CanvasRenderingContext2D, frame: Frame) => void
    const invalidate = vi.fn(),
        drawn = new Set<(ms: number) => void>()
    const control = {
        register: (_: string, layer: typeof draw) => ((draw = layer), () => {}),
        invalidate,
        onDraw: (callback: (ms: number) => void) => (drawn.add(callback), () => void drawn.delete(callback)),
    } as unknown as Control
    const vision = mountVision(control, first, grid, width, 256, () => items, null, engine.light)
    const view = { width, height: 256 }
    /** Desenha um quadro e devolve os blocos pintados, pelo canto esquerdo. */
    const frame = () => {
        calls = []
        invalidate.mockClear()
        draw(context("mapa"), { camera: { x: 0, y: 0, zoom: 1 }, grid, view, map: view } as Frame)
        drawn.forEach((callback) => callback(3))
        const put = calls.filter((c) => c.name === "putImageData")
        return put.map(({ args: [image, x] }) => ({ x: x as number, data: (image as ImageData).data, width: (image as ImageData).width }))
    }
    const settle = () => {
        do frame()
        while (invalidate.mock.calls.length)
    }
    /** Claridade do vermelho num ponto do mapa, pelos blocos pintados neste quadro. */
    const at = (tiles: ReturnType<typeof frame>, x: number, y = 128) => {
        const tile = tiles.find((t) => x >= t.x && x < t.x + 256)!,
            step = 256 / tile.width
        return tile.data[(Math.floor(y / step) * tile.width + Math.floor((x - tile.x) / step)) * 4]
    }
    return { vision, frame, settle, at, invalidate, drawn }
}

it.each(["classic", "rust"] as const)("a luz sai no mesmo quadro e na mesma posição do token, em %s", async (kind) => {
    if (kind === "rust") await engine.runtime.request()
    else setEnginePreference("light", "classic")
    const items = [token(128)],
        { frame, settle, at } = mount(graph(900), items)
    settle()
    // Posição interpolada de um arraste alheio: não é um centro de célula.
    items[0] = { ...items[0], position: { x: 384.5, y: 128.5 } }
    const tiles = frame()
    expect(tiles.map((t) => t.x)).toEqual([256])
    expect(at(tiles, 384)).toBe(255)
    // O bloco de onde a luz saiu volta ao piso no mesmo quadro.
    expect(calls.filter((c) => c.target === "luz" && c.name === "fillRect").map((c) => c.args)).toEqual([[0, 0, 256, 256]])
    expect(calls.filter((c) => c.target === "mapa" && c.name === "drawImage").map((c) => c.mode)).toEqual(["multiply"])
    expect(engine.runtime.snapshot().light.effective).toBe(kind)
})
it("abrir a porta muda a sombra no quadro seguinte, sem remontar nem refazer a luz distante", async () => {
    await engine.runtime.request()
    const { vision, frame, settle, at } = mount(graph(180), [token(128), token(900, torch, "2")])
    settle()
    vision.update(undefined, graph(180, { open: true }))
    asked = []
    const tiles = frame()
    expect(tiles.map((t) => t.x)).toEqual([0])
    expect(asked.map((r) => r[0])).toEqual([0])
    expect(at(tiles, 200)).toBeGreaterThan(107)
    vision.update(undefined, graph(180))
    expect(at(frame(), 200)).toBe(107)
    // Mesma geometria em outro objeto, como em cada atualização da mesa: nada a refazer.
    vision.update(undefined, graph(180))
    expect(frame()).toEqual([])
})
it.each([{ seeThrough: true }, { void: true }])("%o não faz sombra", (kind) => {
    const { frame, at } = mount(graph(180, kind), [token(128)])
    expect(at(frame(), 200)).toBeGreaterThan(107)
})
it("o ambiente novo repinta tudo, e apagar a última luz volta ao piso", () => {
    const items = [token(128)],
        { vision, frame, settle } = mount(graph(900), items)
    settle()
    vision.update(undefined, graph(900, { ambient: { ...dark, level: "dim" } }))
    expect(frame().map((t) => t.x)).toEqual([0])
    items[0] = token(128, { ...torch, enabled: false })
    expect(frame()).toEqual([])
    expect(calls.filter((c) => c.target === "mapa").map((c) => [c.name, c.mode])).toEqual([["fillRect", "multiply"]])
})
it("a porta reaproveita os buffers do núcleo, e apagar a última luz os solta", async () => {
    const base = fakeExports() as unknown as Record<string, () => void>,
        clear = vi.fn(base.meridiano_light_clear)
    core = createWasmCore({ ...base, meridiano_light_clear: clear } as never)
    await engine.runtime.request()
    const items = [token(128)],
        { vision, frame, settle, at } = mount(graph(180), items)
    settle()
    clear.mockClear()
    vision.update(undefined, graph(180, { open: true }))
    expect(at(frame(), 200)).toBeGreaterThan(107)
    vision.update(undefined, graph(180))
    expect(at(frame(), 200)).toBe(107)
    expect(engine.runtime.snapshot().light.effective).toBe("rust")
    expect(clear).not.toHaveBeenCalled()
    items[0] = token(128, { ...torch, enabled: false })
    frame()
    frame()
    expect(clear).toHaveBeenCalledOnce()
    items[0] = token(128)
    expect(at(frame(), 200)).toBe(107)
    vision.destroy()
    expect(clear).toHaveBeenCalledTimes(2)
})
it("o Rust que falha no meio do quadro não deixa buraco: o bloco sai igual pelo clássico", async () => {
    await engine.runtime.request()
    const items = [token(128)],
        { frame, settle } = mount(graph(180), items)
    settle()
    items[0] = token(100)
    fail = "trap"
    const [tile] = frame()
    expect(engine.runtime.snapshot().light).toMatchObject({ phase: "failed", effective: "classic" })
    const other = mount(graph(180), items)
    expect(other.frame()[0].data).toEqual(tile.data)
    expect(engine.runtime.kind("grid")).toBe("rust")
})
it("na divergência, os blocos que o Rust já tinha pintado são refeitos no clássico no mesmo quadro", async () => {
    await engine.runtime.request()
    const items = [token(128), token(900, torch, "2")],
        { frame, settle } = mount(graph(600), items)
    settle()
    items[0] = token(100)
    fail = "wrong"
    clock += COMPARE_MS
    const again = frame().map((t) => t.x)
    // O bloco que mudou e, depois, todos os que têm luz.
    expect(new Set(again)).toEqual(new Set([0, 768]))
    expect(engine.runtime.snapshot().light).toMatchObject({ phase: "failed", reason: "divergence" })
    expect(calls.filter((c) => c.target === "mapa" && c.name === "drawImage")).toHaveLength(1)
})
it("trocar de motor não repinta o que já está certo", async () => {
    await engine.runtime.request()
    const items = [token(128)],
        { frame, settle } = mount(graph(900), items)
    settle()
    setEnginePreference("light", "classic")
    expect(frame()).toEqual([])
    items[0] = token(140)
    expect(frame()).toHaveLength(1)
    expect(engine.runtime.snapshot().light.effective).toBe("classic")
})
it("conta um quadro por desenho com cálculo e solta tudo ao sair", async () => {
    await engine.runtime.request()
    const items = [token(250)],
        { vision, frame, settle, drawn } = mount(graph(900), items)
    settle()
    engine.clear()
    items[0] = token(260)
    frame()
    // Dois blocos, um quadro; os redesenhos sem luz nova não contam.
    for (let i = 0; i < 5; i++) frame()
    const { regions, draws } = engine.lightUsage.snapshot().engines.rust
    expect([regions?.count, draws?.count]).toEqual([2, 1])
    vision.destroy()
    expect(drawn.size).toBe(0)
})
