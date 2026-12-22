/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Control } from "@/features/campaigns/components/maps/MapViewport"
import type { Graph } from "@/features/campaigns/barriers/schema"
import { createRenderer } from "@/features/campaigns/maps/renderer"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { newToken, type View } from "@/features/campaigns/tokens/schema"
import { lightStops, masterFloor } from "@/features/campaigns/vision/master-light"
import { perception } from "@/features/campaigns/vision/perception"
import { mountVision } from "@/features/campaigns/vision/renderer"
import { daylight, normal, type Ambient, type Light } from "@/features/campaigns/vision/schema"

const grid = { ...initialGrid, size: 50, distance: 5, enabled: true, opacity: 1 }
const torch: Light = { enabled: true, bright: 20, dim: 20, angle: 360, direction: 0, intensity: 1, color: "#ffbb66" }
const dark: Ambient = { ...daylight, level: "dark" }
const token = (light?: Light): View => ({
    ...newToken({ kind: "pseudo", name: "Tocha" }, "1", 1, { x: 500, y: 500 }, 0),
    light,
    color: "#ffffff",
    canMove: true,
    canFrame: false,
})
const graph = (ambient: Ambient) => ({ vertices: [], walls: [], doors: [], enabled: false, ambient }) as unknown as Graph

type Call = { target: string; name: string; args: unknown[]; mode: string; fill: unknown }
let calls: Call[], stops: [number, string][]
function context(target: string) {
    const state: Record<string, unknown> = { globalCompositeOperation: "source-over" }
    return new Proxy(state, {
        get(_, key: string) {
            if (key === "canvas") return { width: 800, height: 600 }
            if (key in state) return state[key]
            return (...args: unknown[]) => {
                calls.push({ target, name: key, args, mode: String(state.globalCompositeOperation), fill: state.fillStyle })
                if (key === "createRadialGradient") return { addColorStop: (at: number, color: string) => stops.push([at, color]) }
                if (key === "getTransform") return "matriz do mapa"
            }
        },
        set(_, key: string, value) {
            state[key] = value
            return true
        },
    }) as unknown as CanvasRenderingContext2D
}
function mount(ambient: Ambient | undefined, items: View[]) {
    const layers = new Map<string, (ctx: CanvasRenderingContext2D) => void>()
    const control = {
        register: (slot: string, draw: (ctx: CanvasRenderingContext2D) => void) => {
            layers.set(slot, draw)
            return () => layers.delete(slot)
        },
        invalidate: vi.fn(),
    } as unknown as Control
    const vision = mountVision(control, ambient && graph(ambient), grid, 1000, 1000, () => items, null)
    return { layers, vision }
}
beforeEach(() => {
    calls = []
    stops = []
    vi.stubGlobal(
        "Path2D",
        class {
            lineTo() {}
            closePath() {}
        },
    )
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => context("luz")) as never)
})
afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

it("mantém o mapa do mestre visível e distingue luz plena, penumbra e escuridão", () => {
    const floors = (["bright", "dim", "dark"] as const).map((level) => masterFloor({ ...daylight, level }))
    expect(floors[0]).toEqual([1, 1, 1])
    expect(floors[2]).toEqual([0.42, 0.42, 0.42])
    expect(floors[1][0]).toBeGreaterThan(floors[2][0])
    expect(floors[1][0]).toBeLessThan(floors[0][0])
    expect(Math.min(...masterFloor({ ...daylight, color: "#000033", level: "dim", intensity: 0.1 }))).toBeGreaterThanOrEqual(0.42)
})

it.each([
    ["no escuro", dark],
    ["na luz plena", daylight],
])("usa no centro da luz a mesma cor que o jogador vê %s", (_, ambient) => {
    const observer = {
        ...token(),
        kind: "character" as const,
        responsible: "j",
        public: true,
        sight: normal,
    }
    const player = perception([observer, { ...token(torch), id: "2", public: true }], [], grid, ambient, "j").sample({ x: 500, y: 500 })!
    const floor = masterFloor(ambient),
        [, opacity] = lightStops(torch, ambient)[0]
    const mixed = [1, 0xbb / 255, 0x66 / 255].map((c, i) => c * opacity + floor[i] * (1 - opacity))
    mixed.forEach((c, i) => expect(c).toBeCloseTo(player[i], 5))
})

it("a luz perde força até a borda e some no mapa escurecido", () => {
    const list = lightStops(torch, dark)
    expect(list.map(([at]) => at)).toEqual([0, 0.5, 1])
    expect(list[0][1]).toBeGreaterThan(list[1][1])
    expect(list[1][1]).toBeGreaterThan(list[2][1])
    expect(list[2][1]).toBeLessThan(0.1)
    expect(lightStops({ ...torch, bright: 0 }, dark)[0]).toEqual([0, 1])
    expect(lightStops({ ...torch, dim: 0 }, dark)).toHaveLength(2)
})

it("multiplica o mapa pela luz uma única vez, sem somar cor", () => {
    const { layers, vision } = mount(dark, [token(torch), { ...token(torch), id: "2" }])
    expect([...layers.keys()]).toEqual(["vision"])
    layers.get("vision")!(context("mapa"))
    expect(calls.filter((c) => c.target === "mapa" && c.name === "drawImage").map((c) => c.mode)).toEqual(["multiply"])
    expect(calls.some((c) => c.mode === "screen")).toBe(false)
    const floor = calls.find((c) => c.target === "luz" && c.name === "fillRect")!
    expect(floor.fill).toBe("rgba(107,107,107,1)")
    expect(calls.find((c) => c.target === "luz" && c.name === "setTransform" && c.args[0] === "matriz do mapa")).toBeTruthy()
    expect(calls.filter((c) => c.target === "luz" && c.name === "fill")).toHaveLength(2)
    expect(stops[0]).toEqual([0, "rgba(255,187,102,1)"])
    vision.destroy()
    expect(layers.size).toBe(0)
})

it("não gasta um quadro de luz em plena luz branca e sem fontes acesas", () => {
    const { layers } = mount(daylight, [token({ ...torch, enabled: false })])
    layers.get("vision")!(context("mapa"))
    expect(calls).toEqual([])
})

it("o jogador continua só com o recorte do servidor e a máscara", () => {
    expect([...mount(undefined, []).layers.keys()]).toEqual(["terrain", "mask"])
})

it("pinta a luz sobre o mapa e antes da grade, dos tokens e das marcações", () => {
    const canvas = document.createElement("canvas"),
        drawn: string[] = []
    const ctx = context("mapa")
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(ctx as never)
    const renderer = createRenderer(canvas)
    for (const slot of ["mask", "selection", "tools", "tokens", "objects", "vision", "terrain"] as const)
        renderer.register(slot, () => {
            drawn.push(slot)
            if (slot === "vision") expect(calls.some((c) => c.name === "stroke")).toBe(false)
            if (slot === "objects") expect(calls.some((c) => c.name === "stroke")).toBe(true)
        })
    renderer.draw({
        camera: { x: 0, y: 0, zoom: 1 },
        grid,
        tool: "move",
        pointer: { x: 0, y: 0 },
        free: false,
        selected: false,
        view: { width: 400, height: 300 },
        map: { width: 1000, height: 1000 },
    })
    expect(drawn).toEqual(["terrain", "vision", "objects", "tokens", "tools", "selection", "mask"])
})
