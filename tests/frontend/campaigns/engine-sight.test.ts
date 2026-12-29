/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Control } from "@/features/campaigns/components/maps/MapViewport"
import { classicCore } from "@/features/campaigns/engine/classic"
import { COMPARE_MS } from "@/features/campaigns/engine/light"
import { TableEngine } from "@/features/campaigns/engine/measurement"
import type { Frame } from "@/features/campaigns/maps/renderer"
import { newToken, type View } from "@/features/campaigns/tokens/schema"
import { mountVision } from "@/features/campaigns/vision/renderer"
import type { SceneSource, Wall } from "@/features/campaigns/vision/scene"
import { daylight, type Vision } from "@/features/campaigns/vision/schema"
import type { EngineCore, Watcher } from "@/features/vtt-engine/contracts"
import { setEnginePreference } from "@/features/vtt-engine/preferences"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { fakeExports } from "../../backend/vtt-engine/fake-wasm"
import { grid } from "../../backend/campaigns/light-scenes"

let engine: TableEngine, leave: () => void, clock: number, asked: (readonly Watcher[])[], fail: null | "trap" | "wrong", freed: number
type Call = { target: string; name: string; args: unknown[] }
let calls: Call[]
function context(target: string) {
    const state: Record<string, unknown> = { globalCompositeOperation: "source-over" }
    return new Proxy(state, {
        get: (_, key: string) => (key in state ? state[key] : (...args: unknown[]) => void calls.push({ target, name: key, args })),
        set: (_, key: string, value) => ((state[key] = value), true),
    }) as unknown as CanvasRenderingContext2D
}
const real = () => createWasmCore(fakeExports())
function core(base = real()): EngineCore {
    return {
        ...base,
        sight: {
            prepare: (walls) => {
                const field = base.sight.prepare(walls)
                return {
                    ...field,
                    release: () => (freed++, field.release()),
                    area: (watchers, ...rest) => {
                        if (fail === "trap") throw new Error("trap")
                        asked.push(watchers)
                        const tile = field.area(watchers, ...rest)
                        if (fail === "wrong") tile.mask.fill(2)
                        return tile
                    },
                }
            },
        },
    }
}
const hero = (x: number, id = "hero", self = true) =>
    ({ ...newToken({ kind: "npc", name: id, npcId: "n" }, id, 1, { x, y: 128 }, 1), color: "#fff", canMove: self, canFrame: false, self }) as unknown as View
const eye = (x: number, id = "hero", dark = 5): SceneSource => ({ key: `k-${id}`, id, position: { x, y: 128 }, rotation: 0, sight: { range: 40, dark, angle: 360, direction: 0 } })
const seen = (sources: SceneSource[], walls: Wall[] = [], shared = false) => ({ shared, empty: false, walls, scene: { ambient: { ...daylight, level: "dark" }, sources } }) as Vision

beforeEach(() => {
    calls = []
    asked = []
    fail = null
    freed = 0
    clock = 0
    localStorage.clear()
    setEnginePreference("sight", "auto")
    vi.spyOn(performance, "now").mockImplementation(() => clock)
    vi.stubGlobal("ImageData", class {
        constructor(public data: Uint8ClampedArray, public width: number, public height: number) {}
    })
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => context("luz")) as never)
    engine = new TableEngine(async () => core())
    leave = engine.enter()
})
afterEach(() => {
    leave()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})
function mount(items: View[], first: Vision, gesturing?: () => boolean, sight: TableEngine["sight"] | null = engine.sight) {
    const layers = new Map<string, (ctx: CanvasRenderingContext2D, frame: Frame) => void>(),
        invalidate = vi.fn(),
        drawn = new Set<() => void>(),
        rest = new Set<() => void>(),
        map = document.createElement("img"),
        view = { width: 512, height: 256 }
    const control = {
        register: (slot: string, layer: (ctx: CanvasRenderingContext2D, frame: Frame) => void) => (layers.set(slot, layer), () => {}),
        invalidate,
        onDraw: (callback: () => void) => (drawn.add(callback), () => void drawn.delete(callback)),
        onRest: (callback: () => void) => (rest.add(callback), () => void rest.delete(callback)),
        source: () => map,
        still: () => map,
    } as unknown as Control
    const vision = mountVision(control, undefined, grid, 512, 256, () => items, null, engine.light, { sight: sight ?? undefined, gesturing })
    vision.update(first)
    /** Pinta um quadro e devolve os recortes de luz novos. */
    const frame = (ground = false) => {
        calls = []
        invalidate.mockClear()
        const at = { camera: { x: 0, y: 0, zoom: 1 }, grid, view, map: view, ground } as unknown as Frame
        layers.get("terrain")!(context("mapa"), at)
        if (!ground) layers.get("mask")!(context("mapa"), at)
        drawn.forEach((callback) => callback())
        return calls.filter((c) => c.name === "putImageData").map((c) => c.args[0] as ImageData)
    }
    const settle = () => {
        do frame()
        while (invalidate.mock.calls.length)
    }
    return { vision, frame, settle, items, drawn, rest }
}
const lit = (tiles: ImageData[]) => tiles.map((t) => Array.from(t.data).join()).join("|")

it("em qualquer motor, o quadro sai igual e na posição desenhada do token", async () => {
    const result: string[] = []
    for (const kind of ["classic", "rust"] as const) {
        setEnginePreference("sight", kind === "rust" ? "rust" : "classic")
        if (kind === "rust") await engine.runtime.request()
        const mesa = mount([hero(100)], seen([eye(100, "hero", 40)], [[180, 0, 180, 256]]))
        mesa.settle()
        mesa.items[0] = hero(140.5)
        asked = []
        result.push(lit(mesa.frame()))
        expect(engine.runtime.snapshot().sight.effective).toBe(kind)
        if (kind === "rust") expect(asked[0][0].origin).toEqual({ x: 140.5, y: 128 })
        mesa.vision.destroy()
    }
    expect(result[0]).not.toBe("")
    expect(result[1]).toBe(result[0])
})
it("falha e divergência no meio do quadro saem pelo clássico, sem ponto revelado a mais", async () => {
    await engine.runtime.request()
    const mesa = mount([hero(100)], seen([eye(100)]))
    mesa.settle()
    fail = "wrong"
    clock += COMPARE_MS
    mesa.items[0] = hero(120)
    const wrong = mesa.frame()
    expect(engine.runtime.snapshot().sight).toMatchObject({ phase: "failed", reason: "divergence", effective: "classic" })
    setEnginePreference("sight", "classic")
    const other = mount([hero(120)], seen([eye(100)]))
    // O último recorte de cada camada é o que fica na tela.
    const right = other.frame()
    expect(lit(wrong.slice(-right.length))).toBe(lit(right))
})
it.each(["divergence", "trap"] as const)("a falha (%s) refaz também o bloco que ninguém mexeu, pintado pelo Rust antes dela", async (cause) => {
    await engine.runtime.request()
    // A tocha só alcança o segundo bloco.
    const torch = (x: number): SceneSource => ({ key: "k-tocha", id: "tocha", position: { x, y: 128 }, rotation: 0, light: { bright: 1, dim: 0, angle: 360, direction: 0, intensity: 1, color: "#ff8800" } }),
        scene = seen([eye(100), torch(400)]),
        mesa = mount([hero(100), hero(400, "tocha", false)], scene)
    mesa.settle()
    fail = "wrong"
    mesa.items[0] = hero(120)
    mesa.frame()
    expect(engine.runtime.snapshot().sight.phase).toBe("ready")
    if (cause === "trap") fail = "trap"
    else clock += COMPARE_MS
    mesa.items[1] = hero(410, "tocha", false)
    const after = mesa.frame()
    expect(engine.runtime.snapshot().sight.phase).toBe("failed")
    expect(engine.sightChecks.snapshot().diverged).toBe(cause === "trap" ? 0 : 1)
    setEnginePreference("sight", "classic")
    const right = mount([...mesa.items], scene).frame()
    expect(lit(after.slice(-right.length))).toBe(lit(right))
})
it("a porta aberta muda a luz sem mover ninguém, em qualquer motor", async () => {
    for (const kind of ["classic", "rust"] as const) {
        setEnginePreference("sight", kind)
        if (kind === "rust") await engine.runtime.request()
        const mesa = mount([hero(100)], seen([eye(100, "hero", 40)], [[180, 0, 180, 256]])),
            closed = lit(mesa.frame())
        mesa.vision.update(seen([eye(100, "hero", 40)]))
        const opened = mesa.frame()
        expect(opened.length, kind).toBeGreaterThan(0)
        expect(lit(opened), kind).not.toBe(closed)
        expect(lit(opened), kind).toBe(lit(mount([hero(100)], seen([eye(100, "hero", 40)])).frame()))
    }
})
it("com o gesto em curso, o que está na lista mas fora da visão some mesmo com o token na origem", () => {
    let dragging = true
    const mesa = mount([hero(100)], seen([eye(100, "hero", 40)], [[180, 0, 180, 256]]), () => dragging),
        behind = hero(400, "orc", false)
    mesa.frame()
    expect(mesa.vision.conceals!(behind, false)).toBe(true)
    dragging = false
    expect(mesa.vision.conceals!(behind, false)).toBe(false)
})
it("sem resposta de nenhum motor, a mesa fica coberta e volta sozinha no quadro seguinte", () => {
    setEnginePreference("sight", "classic")
    const error = vi.spyOn(console, "error").mockImplementation(() => {}),
        broken = vi.spyOn(classicCore.sight, "prepare").mockImplementation(() => {
            throw new Error("trap")
        })
    const mesa = mount([hero(100)], seen([eye(100)]))
    mesa.frame()
    expect(calls.filter((c) => c.target === "mapa" && c.name === "drawImage")).toEqual([])
    expect(calls.some((c) => c.target === "mapa" && c.name === "fillRect")).toBe(true)
    expect(error).toHaveBeenCalled()
    broken.mockRestore()
    expect(mesa.frame().length).toBeGreaterThan(0)
})
it("perder o compartilhamento tira o outro observador no quadro seguinte, sem remontar", async () => {
    await engine.runtime.request()
    const both = seen([eye(100), eye(400, "aliado")], [], true),
        mesa = mount([hero(100), hero(400, "aliado", false)], both)
    mesa.settle()
    expect(engine.sightUsage.snapshot().windows).toEqual({ own: 0, shared: 1 })
    asked = []
    mesa.vision.update(seen([eye(100)]))
    mesa.frame()
    mesa.items[0] = hero(110)
    mesa.frame()
    expect(asked.length).toBeGreaterThan(0)
    expect(asked.every((list) => list.length === 1)).toBe(true)
    expect(engine.sightUsage.snapshot().windows.own).toBe(1)
    // Sem nenhum observador, os blocos voltam ao preto coberto, sem nenhum ponto calculado.
    asked = []
    const measured = () => engine.sightUsage.snapshot().engines.rust.delays!.count,
        before = measured()
    mesa.vision.update(seen([]))
    expect(mesa.frame()).toEqual([])
    expect(measured()).toBe(before + 1)
    expect(calls.some((c) => c.target === "luz" && c.name === "fillRect")).toBe(true)
    expect(asked).toEqual([])
})
it("o quadro só do vídeo reaproveita a visão, e não conta como quadro calculado", async () => {
    await engine.runtime.request()
    const mesa = mount([hero(100)], seen([eye(100)]))
    mesa.settle()
    const before = engine.sightUsage.snapshot().engines.rust.frames?.count
    mesa.items[0] = hero(300)
    expect(mesa.frame(true)).toEqual([])
    expect(calls.filter((c) => c.name === "drawImage").length).toBeGreaterThan(1)
    expect(engine.sightUsage.snapshot().engines.rust.frames?.count).toBe(before)
    expect(mesa.frame().length).toBeGreaterThan(0)
})
it("o NPC delegado é visão individual quando o servidor diz que a cena não é compartilhada", () => {
    const npc = { ...hero(100, "npc", false), kind: "npc" } as View
    mount([npc], seen([eye(100, "npc")])).settle()
    expect(engine.sightUsage.snapshot().windows).toEqual({ own: 1, shared: 0 })
})
it("ficar sem cena cobre a mesa e conta o atraso, uma vez só", async () => {
    await engine.runtime.request()
    const mesa = mount([hero(100)], seen([eye(100)])),
        delays = () => engine.sightUsage.snapshot().engines.rust.delays!.count
    mesa.settle()
    const before = delays()
    mesa.vision.update(undefined)
    mesa.frame()
    mesa.frame()
    expect(delays()).toBe(before + 1)
})
it("no repouso solta também a visão preparada no motor, e a volta sai igual", async () => {
    await engine.runtime.request()
    const mesa = mount([hero(100)], seen([eye(100, "hero", 40)], [[180, 0, 180, 256]])),
        first = lit(mesa.frame())
    mesa.settle()
    freed = 0
    mesa.rest.forEach((callback) => callback())
    expect(freed).toBeGreaterThan(0)
    expect(lit(mesa.frame())).toBe(first)
    expect(engine.runtime.snapshot().sight).toMatchObject({ phase: "ready", effective: "rust" })
})
it("sem motor a escolher, o repouso solta as paredes preparadas, e só o próximo recorte as refaz", () => {
    const prepare = vi.spyOn(classicCore.sight, "prepare"),
        mesa = mount([hero(100)], seen([eye(100, "hero", 40)], [[180, 0, 180, 256]]), undefined, null),
        first = lit(mesa.frame())
    mesa.settle()
    expect(prepare).toHaveBeenCalledTimes(1)
    mesa.rest.forEach((callback) => callback())
    expect(prepare).toHaveBeenCalledTimes(1)
    expect(lit(mesa.frame())).toBe(first)
    expect(prepare).toHaveBeenCalledTimes(2)
    expect(prepare.mock.calls[1]).toEqual(prepare.mock.calls[0])
})
it("devolve a memória gráfica quando pedem e solta tudo ao sair", () => {
    const mesa = mount([hero(100)], seen([eye(100)]))
    mesa.settle()
    expect(mesa.frame()).toEqual([])
    mesa.rest.forEach((callback) => callback())
    expect(mesa.frame().length).toBeGreaterThan(0)
    mesa.vision.destroy()
    expect([mesa.drawn.size, mesa.rest.size]).toEqual([0, 0])
})
