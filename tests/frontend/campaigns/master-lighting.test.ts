/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Control } from "@/features/campaigns/components/maps/MapViewport"
import type { Graph } from "@/features/campaigns/barriers/schema"
import { createRenderer, type Frame } from "@/features/campaigns/maps/renderer"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { newToken, type View } from "@/features/campaigns/tokens/schema"
import { masterFloor, masterTile } from "@/features/campaigns/vision/master-light"
import { perception } from "@/features/campaigns/vision/perception"
import { mountVision } from "@/features/campaigns/vision/renderer"
import { maskRaw } from "@/features/campaigns/vision/raster"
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
let calls: Call[]
const frame: Frame = {
    camera: { x: 0, y: 0, zoom: 1 },
    grid,
    tool: "move",
    pointer: { x: 0, y: 0 },
    free: false,
    selected: false,
    view: { width: 1000, height: 1000 },
    map: { width: 1000, height: 1000 },
}
function context(target: string) {
    const state: Record<string, unknown> = { globalCompositeOperation: "source-over" }
    return new Proxy(state, {
        get(_, key: string) {
            if (key === "canvas") return { width: 800, height: 600 }
            if (key in state) return state[key]
            return (...args: unknown[]) => {
                calls.push({ target, name: key, args, mode: String(state.globalCompositeOperation), fill: state.fillStyle })
            }
        },
        set(_, key: string, value) {
            state[key] = value
            return true
        },
    }) as unknown as CanvasRenderingContext2D
}
function mount(ambient: Ambient | undefined, items: View[], [width, height] = [1000, 1000]) {
    const layers = new Map<string, (ctx: CanvasRenderingContext2D, frame: Frame) => void>()
    const control = {
        register: (slot: string, draw: (ctx: CanvasRenderingContext2D, frame: Frame) => void) => {
            layers.set(slot, draw)
            return () => layers.delete(slot)
        },
        invalidate: vi.fn(),
        source: () => undefined,
        still: () => undefined,
    } as unknown as Control
    const vision = mountVision(control, ambient && graph(ambient), grid, width, height, () => items, null)
    return { layers, vision, control }
}
beforeEach(() => {
    calls = []
    // O limite de tempo por quadro é conferido em `light-surface.test.ts`: aqui vale só o orçamento de pontos.
    vi.spyOn(performance, "now").mockReturnValue(0)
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

/** Fatores (0 a 1) do mestre e do jogador no mesmo pixel do mapa, com as mesmas luzes. */
function compare(lights: { light: Light; at?: [number, number] }[], ambient: Ambient, [x, y]: [number, number]) {
    const observer = { ...token(), kind: "character" as const, responsible: "j", public: true, sight: { ...normal, range: 200 } }
    const sources = lights.map(({ light, at = [500, 500] }, i) => ({
        ...token(light),
        id: `luz-${i}`,
        position: { x: at[0], y: at[1] },
        public: true,
    }))
    const view = perception([observer, ...sources], [], grid, ambient, "j")
    return {
        player: view.sample({ x: x + 0.5, y: y + 0.5 })?.slice(0, 3) ?? [],
        master: [...masterTile(view.lights, ambient, [x, y, 1, 1]).data].slice(0, 3).map((c) => c / 255),
    }
}
const equal = ({ player, master }: ReturnType<typeof compare>) =>
    master.forEach((c, i) => expect(Math.abs(c - player[i])).toBeLessThanOrEqual(1 / 255))
const white: Light = { ...torch, color: "#ffffff" }
const dim: Ambient = { ...daylight, level: "dim" }

it.each<[string, Light, Ambient, [number, number]]>([
    ["no centro, no escuro", torch, dark, [500, 500]],
    ["no centro, na luz plena", torch, daylight, [500, 500]],
    ["com intensidade parcial", { ...white, intensity: 0.5 }, dark, [500, 500]],
    ["na borda da luz plena", torch, dark, [690, 500]],
    ["na penumbra", torch, dark, [760, 500]],
    ["na penumbra, com intensidade parcial", { ...torch, intensity: 0.8 }, dark, [710, 500]],
    ["em cena de penumbra, com meia intensidade", { ...white, intensity: 0.5 }, dim, [500, 500]],
    ["em cena de penumbra, fraca e colorida", { ...torch, intensity: 0.3 }, dim, [620, 500]],
    ["no escuro, mais fraca que o piso", { ...white, intensity: 0.3 }, dark, [500, 500]],
    ["no escuro, mais fraca que o piso e longe do centro", { ...torch, intensity: 0.3 }, dark, [690, 500]],
    ["na penumbra de uma luz mais fraca que o piso", { ...white, intensity: 0.3 }, dark, [780, 500]],
    ["sob luz ambiente colorida", { ...torch, intensity: 0.4 }, { ...dim, color: "#3355ff" }, [600, 500]],
])("o mestre vê a mesma luz do jogador %s", (_, light, ambient, at) => equal(compare([{ light }], ambient, at)))

it.each<[number, Ambient]>([
    [0.5, dark],
    [0.5, dim],
    [0.3, dark],
])("no centro de uma luz branca a %f, o mapa é multiplicado só por ela", (intensity, ambient) => {
    const { master } = compare([{ light: { ...white, intensity } }], ambient, [500, 500])
    master.forEach((c) => expect(c).toBeCloseTo(intensity, 2))
})

it("mistura luzes sobrepostas como o jogador, em qualquer ordem", () => {
    const red = { light: { ...torch, color: "#ff0000" } },
        blue = { light: { ...torch, color: "#0000ff" } },
        weak = { light: { ...torch, color: "#00ff00", intensity: 0.4 }, at: [600, 500] as [number, number] }
    const both = compare([red, blue], dark, [500, 500])
    expect(both.master[0]).toBeCloseTo(0.5, 2)
    expect(both.master[1]).toBeCloseTo(0, 2)
    expect(both.master[2]).toBeCloseTo(0.5, 2)
    for (const at of [
        [500, 500],
        [580, 520],
    ] as [number, number][]) {
        const first = compare([red, blue, weak], dark, at)
        equal(first)
        expect(compare([weak, blue, red], dark, at).master).toEqual(first.master)
    }
})

it.each([1, 0.5, 0.3])("na orla, a luz a %f se dissolve no piso do mestre, sem anel escuro", (intensity) => {
    for (const ambient of [dark, dim]) {
        const floor = masterFloor(ambient)[0],
            at = (x: number) => compare([{ light: { ...white, intensity } }], ambient, [x, 500]).master[0]
        // Raio da luz: 400 px. Do lado de dentro e do lado de fora da orla, o mesmo piso.
        for (const x of [880, 898, 902, 950]) expect(at(x)).toBeCloseTo(floor, 2)
        // Com a luz plena, nenhum ponto do caminho fica visivelmente mais escuro que o mapa em volta.
        if (intensity === 1) for (let x = 500; x < 950; x += 5) expect(at(x)).toBeGreaterThan(floor - 0.06)
    }
})

it.each<[string, number, Ambient]>([
    ["no escuro", 0.3, dark],
    ["em cena de penumbra", 0.5, dim],
])("sem penumbra própria, a luz fraca %s também volta ao piso no limite do raio, sem corte", (_, intensity, ambient) => {
    const light = { ...white, dim: 0, intensity },
        floor = masterFloor(ambient)[0],
        at = (x: number) => compare([{ light }], ambient, [x, 500]).master[0]
    // Raio da luz: 200 px. O último ponto iluminado e o primeiro fora dele quase não diferem.
    expect(Math.abs(at(700) - at(699))).toBeLessThan(0.02)
    expect(at(700)).toBeCloseTo(floor, 2)
    for (let x = 660; x < 720; x++) expect(Math.abs(at(x + 1) - at(x))).toBeLessThan(0.02)
    // Até a faixa final (10% do raio), vale o fator do jogador.
    for (const x of [500, 600, 678]) equal(compare([{ light }], ambient, [x, 500]))
})

it("luzes fracas que se cruzam não criam corte no limite de nenhuma delas", () => {
    // A segunda luz termina em x = 700, dentro da orla da primeira.
    const lights = [
            { light: { ...white, intensity: 0.3 }, at: [360, 500] as [number, number] },
            { light: { ...white, dim: 0, intensity: 0.3 } },
        ],
        at = (x: number) => compare(lights, dark, [x, 500]).master[0]
    for (let x = 640; x < 780; x++) expect(Math.abs(at(x + 1) - at(x))).toBeLessThan(0.02)
})

it("a luz forte sem penumbra mantém o raio e a claridade do jogador até o fim", () => {
    const at = (x: number) => compare([{ light: { ...white, dim: 0 } }], dark, [x, 500])
    for (const x of [600, 690, 699]) equal(at(x))
    expect(at(701).master[0]).toBeCloseTo(0.42, 2)
})

it("sob luz ambiente colorida, a luz forte sem penumbra não ganha um anel mais claro no limite", () => {
    const at = (x: number) => compare([{ light: { ...white, dim: 0 } }], { ...dark, color: "#ff0000" }, [x, 500])
    for (const x of [600, 690, 699]) equal(at(x))
    at(701).master.forEach((c) => expect(c).toBeCloseTo(0.42, 2))
})

it("multiplica o mapa pela luz uma única vez, sem somar cor", () => {
    const { layers, vision } = mount(dark, [token(torch), { ...token(torch), id: "2" }])
    expect([...layers.keys()]).toEqual(["vision"])
    layers.get("vision")!(context("mapa"), frame)
    expect(calls.filter((c) => c.target === "mapa" && c.name === "drawImage").map((c) => c.mode)).toEqual(["multiply"])
    expect(calls.some((c) => c.mode === "screen")).toBe(false)
    expect(calls.find((c) => c.target === "luz" && c.name === "fillRect")!.fill).toBe("rgb(107,107,107)")
    vision.destroy()
    expect(layers.size).toBe(0)
})

it("recalcula só os blocos que a luz deixou ou alcançou", () => {
    const items = [token({ ...torch, bright: 5, dim: 5 })]
    const { layers, control } = mount(dark, items)
    /** Blocos do mapa pintados no quadro, direto ou pelo rascunho reduzido. */
    const painted = () => {
        calls = []
        vi.mocked(control.invalidate).mockClear()
        layers.get("vision")!(context("mapa"), frame)
        const scaled = calls.filter((c) => c.target === "luz" && c.name === "drawImage").map((c) => c.args.slice(5, 7).join(":"))
        return scaled.length ? scaled : calls.filter((c) => c.name === "putImageData").map((c) => c.args.slice(1).join(":"))
    }
    expect(painted()).toEqual(["256:256", "512:256", "256:512", "512:512"])
    while (vi.mocked(control.invalidate).mock.calls.length) painted()
    expect(painted()).toEqual([])
    items[0] = { ...items[0], position: { x: 880, y: 500 } }
    expect(painted()).toEqual(["768:256", "768:512"])
    expect(calls.filter((c) => c.target === "luz" && c.name === "fillRect").map((c) => c.args.slice(0, 2).join(":"))).toEqual([
        "256:256",
        "512:256",
        "256:512",
        "512:512",
    ])
})

it("numa área grande, mostra a luz reduzida na hora e a refina nos quadros seguintes", () => {
    const { layers, control } = mount(dark, [token({ ...torch, bright: 60, dim: 60 })])
    const run = () => {
        calls = []
        vi.mocked(control.invalidate).mockClear()
        layers.get("vision")!(context("mapa"), frame)
        return calls.filter((c) => c.target === "luz" && c.name === "putImageData").length
    }
    expect(run()).toBe(16)
    expect(calls.filter((c) => c.target === "luz" && c.name === "drawImage")).toHaveLength(16)
    expect(control.invalidate).toHaveBeenCalled()
    for (let n = 0; n < 12 && vi.mocked(control.invalidate).mock.calls.length; n++) run()
    expect(control.invalidate).not.toHaveBeenCalled()
    expect(run()).toBe(0)
})

it("num mapa de 27 megapixels, o Canvas de luz cabe no limite do Safari do iOS em qualquer zoom", () => {
    const size: [number, number] = [6000, 4500],
        made: HTMLCanvasElement[] = [],
        create = document.createElement.bind(document)
    vi.spyOn(document, "createElement").mockImplementation(((name: string) => {
        const element = create(name)
        if (name === "canvas") made.push(element as HTMLCanvasElement)
        return element
    }) as typeof document.createElement)
    const { layers } = mount(dark, [token({ ...torch, bright: 60, dim: 60 })], size)
    for (const view of [
        { width: 390, height: 844 },
        { width: 1366, height: 1024 },
        { width: 3840, height: 2160 },
    ])
        for (const zoom of [0.1, 0.25, 0.26, 0.5, 0.51, 1, 3]) {
            calls = []
            layers.get("vision")!(context("mapa"), { ...frame, view, camera: { x: 0, y: 0, zoom } })
            for (const { width, height } of made) expect(width * height).toBeLessThanOrEqual(16777216)
            // A tocha é calculada e o Canvas de luz cobre toda a área visível do mapa.
            const [drawn] = calls.filter((c) => c.target === "mapa" && c.name === "drawImage")
            expect(drawn.mode).toBe("multiply")
            const [x, y, w, h] = drawn.args.slice(5) as number[]
            expect([x, y]).toEqual([0, 0])
            expect(w).toBeGreaterThanOrEqual(Math.min(size[0], view.width / zoom))
            expect(h).toBeGreaterThanOrEqual(Math.min(size[1], view.height / zoom))
        }
    expect(made.length).toBeGreaterThan(0)
})

it("ao arrastar o mapa, aproveita os blocos calculados e pinta só os que entraram na tela", () => {
    const { layers, control } = mount(dark, [token({ ...torch, bright: 60, dim: 60 })], [6000, 4500])
    const view = { width: 512, height: 512 }
    const run = (x: number) => {
        calls = []
        vi.mocked(control.invalidate).mockClear()
        layers.get("vision")!(context("mapa"), { ...frame, view, camera: { x: -x, y: 0, zoom: 1 } })
        return calls.filter((c) => c.target === "luz" && c.name === "putImageData").map((c) => c.args.slice(1))
    }
    expect(run(0)).toHaveLength(4)
    while (vi.mocked(control.invalidate).mock.calls.length) run(0)
    // Uma coluna nova (x = 512): dois blocos, na posição deles dentro do trecho 256–768.
    expect(run(256)).toEqual([
        [256, 0],
        [256, 256],
    ])
    expect(run(256)).toEqual([])
    // O Canvas anterior entra deslocado uma coluna à esquerda.
    run(512)
    const moved = calls.find((c) => c.target === "luz" && c.name === "drawImage")!
    expect(moved.args.slice(5)).toEqual([-256, 0, 512, 512])
})

it("não gasta um quadro de luz em plena luz branca e sem fontes acesas", () => {
    const { layers } = mount(daylight, [token({ ...torch, enabled: false })])
    layers.get("vision")!(context("mapa"), frame)
    expect(calls).toEqual([])
})

it("o jogador tem só o mapa sob a luz recebida e a máscara", () => {
    expect([...mount(undefined, []).layers.keys()]).toEqual(["terrain", "mask"])
})

// RGBA fixo, obtido com o código anterior à DND-121: não recalcule com `perception` ao mudar a luz.
it.each([
    [
        "escuro",
        "dark" as const,
        {
            "200,100": [160, 88, 32, 255],
            "200,180": [56, 31, 11, 255],
            "200,80": [106, 68, 44, 255],
            "60,100": [72, 72, 72, 255],
            "130,100": [200, 110, 40, 255],
            "280,100": [0, 0, 0, 0],
            "20,20": [0, 0, 0, 0],
        },
    ],
    [
        "penumbra",
        "dim" as const,
        {
            "200,100": [148, 94, 50, 255],
            "200,180": [84, 59, 37, 255],
            "200,80": [109, 76, 53, 255],
            "60,100": [160, 130, 100, 255],
            "130,100": [178, 121, 73, 255],
            "280,100": [0, 0, 0, 0],
            "20,20": [77, 62, 48, 255],
        },
    ],
])("a máscara aplicada ao mapa dá os mesmos pixels do recorte antigo com ambiente em %s", (_, level, expected) => {
    const width = 400,
        height = 200,
        map = [200, 150, 100]
    const at = (id: string, x: number, y: number, light?: Light) => ({ ...token(light), id, position: { x, y }, public: true })
    const observer = {
        ...at("1", 100, 100),
        kind: "character" as const,
        responsible: "j",
        sight: { ...normal, range: 40, dark: 5 },
    }
    const view = perception(
        [
            observer,
            at("2", 200, 100, { ...torch, bright: 5, dim: 5, intensity: 0.8 }),
            at("3", 200, 60, { ...torch, bright: 2, dim: 2, intensity: 0.5, color: "#3366ff" }),
        ],
        [{ a: { x: 260, y: 0 }, b: { x: 260, y: height } }],
        grid,
        { level, shared: false, color: "#ccddff", intensity: 1 },
        "j",
    )
    const { data, night } = maskRaw(view, [0, 0, width, height])
    for (const [key, rgba] of Object.entries(expected)) {
        const [x, y] = key.split(",").map(Number),
            i = (y * width + x) * 4
        expect(data[i + 3]).toBe(rgba[3])
        if (!rgba[3]) continue
        // A mesma conta do Canvas: `color` com preto deixa só a luminância; `multiply` aplica a luz.
        const gray = map[0] * 0.3 + map[1] * 0.59 + map[2] * 0.11
        map.forEach((c, k) => {
            const lit = ((night?.[i + 3] ? gray : c) * data[i + k]) / 255
            expect(Math.abs(lit - rgba[k]), `${key} canal ${k}`).toBeLessThanOrEqual(1)
        })
    }
})

it("a máscara do jogador cobre as entidades: terreno, tokens e só então o que está oculto", () => {
    const canvas = document.createElement("canvas"),
        ctx = context("mapa"),
        order: string[] = []
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValueOnce(ctx as never)
    const renderer = createRenderer(canvas)
    renderer.register("tokens", () => order.push("tokens"))
    const register: Control["register"] = (slot, draw) =>
        renderer.register(slot, (target, f) => {
            order.push(slot)
            draw(target, f)
        })
    const image = document.createElement("img")
    const control = { register, invalidate: vi.fn(), source: () => image, still: () => image } as unknown as Control
    const eye = { key: "k", position: { x: 500, y: 500 }, rotation: 0, sight: { range: 20, dark: 0, angle: 360, direction: 0 } }
    mountVision(control, undefined, grid, 1000, 1000, () => [], null).update({
        shared: false,
        empty: false,
        walls: [],
        scene: { ambient: daylight, sources: [eye] },
    })
    calls = []
    renderer.draw(frame)
    expect(order).toEqual(["terrain", "tokens", "mask"])
    expect(calls.filter((c) => c.target === "mapa" && c.name === "drawImage")).toHaveLength(3)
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
    renderer.draw(frame)
    expect(drawn).toEqual(["terrain", "vision", "objects", "tokens", "tools", "selection", "mask"])
})
