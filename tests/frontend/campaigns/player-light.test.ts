/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Control } from "@/features/campaigns/components/maps/MapViewport"
import type { Frame } from "@/features/campaigns/maps/renderer"
import type { View } from "@/features/campaigns/tokens/schema"
import { eligible, type Source } from "@/features/campaigns/vision/perception"
import { playerLight } from "@/features/campaigns/vision/player-light"
import { mountVision } from "@/features/campaigns/vision/renderer"
import { encodeWalls, sceneView } from "@/features/campaigns/vision/scene"
import type { Vision } from "@/features/campaigns/vision/schema"
import { expected, grid, scenes, size, type LightScene } from "../../backend/campaigns/light-scenes"

/** Cena como a sala a entrega ao jogador `j`; `hidden` são tokens que ele não vê. */
function received({ items, walls, ambient }: LightScene, hidden: string[] = []) {
    const ids = new Set(items.map((t) => t.id).filter((id) => !hidden.includes(id)))
    const observes = (id: string) => eligible(items.find((t) => t.id === id)!, "j", ambient.shared)
    return { walls: encodeWalls(walls), scene: sceneView(items, ambient, ids, observes, (id) => `k${id}`) }
}
const scene = (name: string) => scenes.find((s) => s.name === name)!
const moved = (items: Source[], id: string, x: number, y: number) => items.map((t) => (t.id === id ? { ...t, position: { x, y } } : t))
type Pixels = ReturnType<ReturnType<typeof playerLight>["pixels"]>
/** Luz do ponto, como o jogador a vê, e se ele está coberto. */
function at({ width, layers: [lit, cover, night] }: Pixels, x: number, y: number) {
    const i = (y * width + x) * 4
    return { lit: [...lit!.subarray(i, i + 3)], covered: cover![i + 3] === 255, night: night?.[i + 3] ? 1 : 0 }
}

it.each(scenes)("o navegador calcula os mesmos valores da máscara do servidor: $name", (s) => {
    const light = playerLight({ grid, ...size, items: () => s.items })
    light.update(received(s))
    light.read()
    const pixels = light.pixels([0, 0, size.width, size.height], 1)
    for (const [point, [r, g, b, alpha, night]] of Object.entries(expected[s.name])) {
        const [x, y] = point.split(",").map(Number)
        expect(at(pixels, x, y), point).toEqual({ lit: alpha ? [r, g, b] : [0, 0, 0], covered: !alpha, night })
    }
})

it("arrastar o token muda a visão no quadro seguinte, sem nada novo da sala, e cancelar volta à anterior", () => {
    const s = scene("visão no escuro sem nenhuma luz")
    let drawn = s.items
    const light = playerLight({ grid, ...size, items: () => drawn })
    light.update(received(s))
    const seen = () => {
        light.read()
        const pixels = light.pixels([0, 0, size.width, size.height], 1)
        return [at(pixels, 100, 100), at(pixels, 300, 100)].map((p) => !p.covered)
    }
    expect(seen()).toEqual([true, false])
    drawn = moved(s.items, "1", 300, 100)
    expect(seen()).toEqual([false, true])
    expect([light.sees({ x: 100, y: 100 }), light.sees({ x: 300, y: 100 })]).toEqual([false, true])
    drawn = s.items
    expect(seen()).toEqual([true, false])
})

it("a tocha oculta do grupo acompanha o condutor desenhado, e a luz anônima vai para a posição recebida", () => {
    const base = scene("porta aberta"),
        s: LightScene = { ...base, walls: [], items: base.items.map((t) => ({ ...t, groupId: "g" })) }
    let drawn = s.items.filter((t) => t.id === "1"),
        shifts = new Map<string, { x: number; y: number }>()
    const light = playerLight({ grid, ...size, items: () => drawn, moved: () => shifts })
    const cena = received(s, ["2"])
    expect(cena.scene.sources[1]).toMatchObject({ key: "k2", lead: { id: "1", offset: { x: 100, y: 0 } } })
    expect(cena.scene.sources[1]).not.toHaveProperty("id")
    light.update(cena)
    const center = (x: number) => {
        light.read()
        return at(light.pixels([0, 0, size.width, size.height], 1), x, 100).lit
    }
    const torch = expected["porta aberta"]["200,100"].slice(0, 3)
    expect(center(200)).toEqual(torch)
    drawn = moved(drawn, "1", 150, 100)
    expect(center(250)).toEqual(torch)
    shifts = new Map([["k2", { x: 60, y: 100 }]])
    expect(center(60)).toEqual(torch)
    expect(center(250)).toEqual([0, 0, 0])
})

type Call = { name: string; args: unknown[]; mode: string; fill: unknown }
const recorder = () => {
    const calls: Call[] = [],
        state: Record<string, unknown> = { globalCompositeOperation: "source-over" }
    const ctx = new Proxy(state, {
        get: (_, key: string) =>
            key in state
                ? state[key]
                : (...args: unknown[]) => void calls.push({ name: key, args, mode: String(state.globalCompositeOperation), fill: state.fillStyle }),
        set: (_, key: string, value) => {
            state[key] = value
            return true
        },
    }) as unknown as CanvasRenderingContext2D
    return { ctx, calls }
}
const frame = { camera: { x: 0, y: 0, zoom: 1 }, view: size, map: size } as Frame
function mount(items: () => Source[], source: () => HTMLElement | undefined) {
    const layers = new Map<string, (ctx: CanvasRenderingContext2D, frame: Frame) => void>()
    const control = {
        register: (slot: string, draw: (ctx: CanvasRenderingContext2D, frame: Frame) => void) => {
            layers.set(slot, draw)
            return () => layers.delete(slot)
        },
        invalidate: vi.fn(),
        source,
        still: source,
    } as unknown as Control
    const vision = mountVision(control, undefined, grid, size.width, size.height, items as unknown as () => View[], null)
    const draw = (slot: string) => {
        const { ctx, calls } = recorder()
        layers.get(slot)!(ctx, frame)
        return calls
    }
    return { vision, draw, layers }
}
beforeEach(() => {
    vi.stubGlobal(
        "ImageData",
        class {
            constructor(
                public data: Uint8ClampedArray,
                public width: number,
                public height: number,
            ) {}
        },
    )
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => recorder().ctx) as never)
})
afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

it("desenha o quadro atual do mapa sob a luz e a cobertura do mesmo cálculo, também com vídeo", () => {
    const s = scene("visão no escuro sem nenhuma luz"),
        video = document.createElement("video"),
        still = document.createElement("img")
    let source: HTMLElement = video
    const { vision, draw, layers } = mount(
        () => s.items,
        () => source,
    )
    vision.update({ shared: false, empty: false, ...received(s) } as Vision)
    for (const map of [video, still]) {
        source = map
        const terrain = draw("terrain").filter((c) => c.name === "drawImage")
        expect(terrain.map((c) => c.mode)).toEqual(["source-over", "color", "multiply"])
        expect(terrain[0].args).toEqual([map, 0, 0, size.width, size.height])
        const mask = draw("mask")
        expect(mask.map((c) => c.name)).toEqual(["drawImage"])
        expect(mask[0].args.slice(5)).toEqual([0, 0, size.width, size.height])
    }
    vision.destroy()
    expect(layers.size).toBe(0)
})

it.each<[string, Vision | undefined, boolean]>([
    ["antes de a sala enviar a cena", { shared: false, empty: false } as Vision, true],
    ["sem perspectiva", undefined, true],
    ["sem o mapa carregado", { shared: false, empty: false, ...received(scenes[0]) } as Vision, false],
])("cobre o mapa inteiro %s", (_, next, loaded) => {
    const map = document.createElement("img")
    const { vision, draw } = mount(
        () => scenes[0].items,
        () => (loaded ? map : undefined),
    )
    vision.update(next)
    expect(draw("terrain")).toEqual([])
    expect(draw("mask")).toMatchObject([{ name: "fillRect", args: [0, 0, size.width, size.height], fill: "#060811" }])
})
