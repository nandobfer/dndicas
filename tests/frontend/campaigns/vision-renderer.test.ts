/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Graph } from "@/features/campaigns/barriers/schema"
import type { Control } from "@/features/campaigns/components/maps/MapViewport"
import * as exploration from "@/features/campaigns/exploration/renderer"
import type { Box, Description } from "@/features/campaigns/maps/invalidation"
import type { Frame } from "@/features/campaigns/maps/renderer"
import type { TableSession } from "@/features/campaigns/table/realtime/session"
import { newToken, type View } from "@/features/campaigns/tokens/schema"
import { darken, VEIL } from "@/features/campaigns/vision/light-mask"
import { mountVision } from "@/features/campaigns/vision/renderer"
import type { SceneSource } from "@/features/campaigns/vision/scene"
import { daylight, type Light, type Vision } from "@/features/campaigns/vision/schema"
import { grid } from "../../backend/campaigns/light-scenes"

it("escurece só os pontos lembrados", () => {
    const pixels = new Uint8ClampedArray([255, 0, 17, 255, 255, 0, 17, 255])
    darken(pixels, new Uint8ClampedArray([0, 0, 0, 255, 0, 0, 0, 0]))
    expect([...pixels]).toEqual([38, 42, 52, 255, 0, 0, 0, 0])
})

type Layer = (ctx: CanvasRenderingContext2D, frame: Frame) => void
type Call = { target: string; name: string; args: unknown[]; fill: unknown }
let calls: Call[]
function context(target: string) {
    const state: Record<string, unknown> = { globalCompositeOperation: "source-over" }
    return new Proxy(state, {
        get: (_, key: string) => (key in state ? state[key] : (...args: unknown[]) => void calls.push({ target, name: key, args, fill: state.fillStyle })),
        set: (_, key: string, value) => ((state[key] = value), true),
    }) as unknown as CanvasRenderingContext2D
}
const view = { width: 512, height: 256 }
/** Os mesmos dois passos do Canvas da mesa: descrever as camadas e, se for o caso, pintá-las. */
function mount(graph: Graph | undefined, items: View[], room: TableSession | null = null) {
    const layers = new Map<string, { layer: Layer; describe: (frame: Frame) => Description }>(),
        invalidate = vi.fn(),
        map = document.createElement("img")
    const control = {
        register: (slot: string, layer: Layer, describe: (frame: Frame) => Description) => (layers.set(slot, { layer, describe }), () => {}),
        invalidate,
        source: () => map,
        still: () => map,
    } as unknown as Control
    const vision = mountVision(control, graph, grid, view.width, view.height, () => items, room)
    const at = (ground: boolean) => ({ camera: { x: 0, y: 0, zoom: 1 }, grid, view, map: view, ground }) as unknown as Frame
    const describe = () => {
        calls = []
        invalidate.mockClear()
        return Object.fromEntries([...layers].map(([slot, layer]) => [slot, layer.describe(at(false))]))
    }
    const paint = (ground = false) => {
        calls = []
        for (const [slot, { layer }] of layers) if (!ground || slot !== "mask") layer(context(slot), at(ground))
        return calls
    }
    const settle = () => {
        do {
            describe()
            paint()
        } while (invalidate.mock.calls.length)
    }
    return { vision, items, describe, paint, settle, invalidate }
}
const lights = () => calls.filter(({ name }) => name === "putImageData").length
beforeEach(() => {
    calls = []
    vi.spyOn(performance, "now").mockReturnValue(0)
    vi.stubGlobal("ImageData", class {
        constructor(public data: Uint8ClampedArray, public width: number, public height: number) {}
    })
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => context("luz")) as never)
})
afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

describe("visão do jogador na composição", () => {
    const hero = (x: number) => ({ ...newToken({ kind: "npc", name: "hero", npcId: "n" }, "hero", 1, { x, y: 128 }, 1), color: "#fff", canMove: true, canFrame: false, self: true }) as unknown as View
    const eye = (x: number): SceneSource => ({ key: "k", id: "hero", position: { x, y: 128 }, rotation: 0, sight: { range: 40, dark: 5, angle: 360, direction: 0 } })
    const seen = () => ({ shared: false, empty: false, walls: [], scene: { ambient: { ...daylight, level: "dark" }, sources: [eye(100)] } }) as unknown as Vision

    it("parada, não pede nada; o token anda e a luz e a cobertura mudam no mesmo quadro", () => {
        const mesa = mount(undefined, [hero(100)])
        mesa.vision.update(seen())
        expect(mesa.describe()).toMatchObject({ terrain: { full: true }, mask: { full: true } })
        mesa.paint()
        mesa.settle()
        expect(mesa.describe()).toMatchObject({ terrain: { full: false, boxes: [] }, mask: { full: false, boxes: [] } })
        mesa.items[0] = hero(140)
        const { terrain, mask } = mesa.describe()
        expect(lights()).toBeGreaterThan(0)
        expect(terrain.boxes!.length).toBeGreaterThan(0)
        expect(mask.boxes).toEqual(terrain.boxes)
        mesa.paint()
        expect(lights()).toBe(0)
    })
    it("a lembrança que chega refaz também o que a suavização alcança em volta dela", () => {
        const draw = vi.fn(() => [] as Box[])
        vi.spyOn(exploration, "memoryLayer").mockReturnValue({ draw, update: vi.fn(), reset: vi.fn(), destroy: vi.fn() })
        const mesa = mount(undefined, [hero(100)], { movedSources: () => new Map(), frames: () => [] } as unknown as TableSession)
        mesa.vision.update(seen())
        mesa.settle()
        draw.mockReturnValue([[256, 0, 256, 256]])
        const { terrain, mask } = mesa.describe()
        expect(terrain.boxes).toEqual([])
        expect(mask.boxes).toEqual([[254, -2, 260, 260]])
    })
    it("sem visão válida, a mesa fica coberta por inteiro até ela voltar", () => {
        const mesa = mount(undefined, [hero(100)])
        const covered = () => mesa.paint().some(({ target, name, args, fill }) => target === "mask" && name === "fillRect" && fill === VEIL && args.join() === "0,0,512,256")
        mesa.describe()
        expect(covered()).toBe(true)
        mesa.vision.update(seen())
        mesa.settle()
        expect(covered()).toBe(false)
        mesa.vision.update(undefined)
        expect(mesa.invalidate).toHaveBeenLastCalledWith(undefined)
        expect(mesa.describe()).toMatchObject({ terrain: { full: true }, mask: { full: true } })
        expect(covered()).toBe(true)
        expect(calls.some(({ target }) => target === "terrain")).toBe(false)
    })
    it("quadro só do vídeo usa a visão do último quadro inteiro, mesmo com o token em outro lugar", () => {
        const mesa = mount(undefined, [hero(100)])
        mesa.vision.update(seen())
        mesa.settle()
        mesa.items[0] = hero(200)
        expect(mesa.paint(true).some(({ target, name }) => target === "terrain" && name === "drawImage")).toBe(true)
        expect(lights()).toBe(0)
        expect(mesa.describe().terrain.boxes!.length).toBeGreaterThan(0)
    })
})
describe("luz do mestre na composição", () => {
    const torch: Light = { enabled: true, bright: 5, dim: 5, angle: 360, direction: 0, intensity: 1, color: "#ffbb66" }
    const graph = { vertices: [], walls: [], doors: [], enabled: false, ambient: { ...daylight, level: "dark" } } as unknown as Graph
    const lamp = (x: number, light?: Light) => ({ ...newToken({ kind: "pseudo", name: "Tocha" }, "1", 1, { x, y: 128 }, 0), light, color: "#fff", canMove: true, canFrame: false }) as View

    it("só a luz que mudou é refeita, e apagar a última refaz o fundo", () => {
        const mesa = mount(graph, [lamp(100, torch)])
        expect(mesa.describe().vision.full).toBe(true)
        mesa.paint()
        mesa.settle()
        expect(mesa.describe().vision).toEqual({ full: false, boxes: [] })
        mesa.items[0] = lamp(140, torch)
        expect(mesa.describe().vision.boxes!.length).toBeGreaterThan(0)
        mesa.settle()
        mesa.items[0] = lamp(140)
        expect(mesa.describe().vision).toEqual({ full: true })
        expect(mesa.paint().some(({ target, name }) => target === "vision" && name === "fillRect")).toBe(true)
        expect(mesa.describe().vision).toEqual({ full: false })
    })
})
