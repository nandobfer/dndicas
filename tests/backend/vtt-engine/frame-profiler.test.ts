/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Composed } from "@/features/campaigns/maps/composition"
import { checking, elsewhere, FrameProfiler, mark, stage, type FrameRecord } from "@/features/campaigns/engine/frame-profiler"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { fakeExports } from "./fake-wasm"

let clock = 0,
    leave: () => void,
    profiler: FrameProfiler
const observer = { frame: vi.fn<(record: FrameRecord) => void>(), ground: vi.fn(), outside: vi.fn(), dropped: vi.fn(), overhead: vi.fn() },
    surfaces = [{ full: true, regions: 1, area: 100, reused: 0 }] as unknown as Composed[],
    camera = { x: 0, y: 0, zoom: 1 },
    spend = (ms: number) => void (clock += ms)
const hide = (hidden: boolean) => {
    Object.defineProperty(document, "hidden", { configurable: true, value: hidden })
    document.dispatchEvent(new Event("visibilitychange"))
}
beforeEach(() => {
    clock = 1000
    vi.spyOn(performance, "now").mockImplementation(() => clock)
    for (const spy of Object.values(observer)) spy.mockReset()
    profiler = new FrameProfiler(observer)
    leave = profiler.enter()
})
afterEach(() => {
    leave()
    Reflect.deleteProperty(document, "hidden")
    vi.restoreAllMocks()
})
/** Um quadro inteiro, pedido `waited` ms antes de começar. */
function frame(work: () => void, { waited = 0, at = camera, open = profiler.canvas() } = {}) {
    const asked = clock
    spend(waited)
    const close = open(at, asked)
    work()
    close(surfaces)
    return observer.frame.mock.lastCall![0]
}

it("o que roda dentro de outra etapa conta uma vez só, e a soma é a do desenho", () => {
    const { spent, draw, waited } = frame(
        () => {
            spend(1)
            stage("sight", () => {
                spend(4)
                stage("fog", () => spend(5))
                spend(3)
            })
        },
        { waited: 9 },
    )
    expect(Object.fromEntries(spent)).toEqual({ other: 1, sight: 7, fog: 5 })
    expect([draw, waited]).toEqual([13, 9])
})
it("etapa ausente não vira zero, e a que durou zero é uma medida", () => {
    const { spent } = frame(() => stage("grid", () => {}))
    expect(spent.get("grid")).toBe(0)
    expect(spent.has("map")).toBe(false)
})
it("um erro na etapa chega intacto, devolve o tempo a quem a chamou e não prende o quadro seguinte", () => {
    const failure = new Error("mapa"),
        close = profiler.canvas()(camera)
    expect(() => stage("map", () => {
        spend(2)
        throw failure
    })).toThrow(failure)
    close()
    expect(observer.dropped).toHaveBeenCalledOnce()
    expect(observer.frame).not.toHaveBeenCalled()
    expect(Object.fromEntries(frame(() => spend(1)).spent)).toEqual({ other: 1 })
})
it("a conferência com o clássico não é trabalho da etapa nem do motor", () => {
    const { spent, kinds } = frame(() =>
        stage("light", () => {
            spend(2)
            checking(() => spend(30))
            profiler.operated("light", "rust", 32)
        }),
    )
    expect(Object.fromEntries(spent)).toEqual({ other: 0, light: 2, checks: 30 })
    expect(kinds).toEqual({ light: "rust" })
})
it("fora do desenho, a conta do motor fica à parte e também perde a conferência", () => {
    spend(4)
    checking(() => spend(6))
    profiler.operated("collision", "rust", 10)
    spend(50)
    profiler.operated("collision", "rust", 3)
    expect(observer.outside.mock.calls).toEqual([["collision", "rust", 4], ["collision", "rust", 3]])
    expect(observer.frame).not.toHaveBeenCalled()
})
/** Quadros seguidos do mesmo mapa, cada um com 5 ms de desenho. */
function gestures() {
    const open = profiler.canvas()
    let at = { ...camera }
    const next = (change: Partial<typeof camera>, waited: number, cost = 5) => frame(() => spend(cost), { open, waited, at: (at = { ...at, ...change }) })
    next({}, 0)
    return {
        pan: (waited = 0) => next({ x: at.x + 1 }, waited),
        zoom: (cost?: number) => next({ zoom: at.zoom * 1.1 }, 0, cost),
        drag: () => (mark("tokens"), next({}, 0)),
        redraw: () => next({}, 0),
    }
}
it("o repouso não vira pausa, mas a página travada com um quadro pedido vira", () => {
    const { pan } = gestures()
    expect(pan().interval).toBeNull()
    expect(pan(700).interval).toBe(705)
    spend(5000)
    expect(pan().interval).toBeNull()
})
it("aba oculta: o quadro é descartado e o que foi pedido antes de ela voltar também", () => {
    const open = profiler.canvas(),
        asked = clock
    hide(true)
    open(camera)(surfaces)
    spend(60000)
    hide(false)
    open(camera, asked)(surfaces)
    expect(observer.frame).not.toHaveBeenCalled()
    expect(observer.dropped).toHaveBeenCalledTimes(2)
    spend(1)
    expect(frame(() => spend(5), { open })).toMatchObject({ interval: null, waited: 0 })
})
it("dá nome ao quadro pelo que o trabalho anunciou, inclusive antes do desenho, e só uma vez", () => {
    const open = profiler.canvas()
    mark("tokens")
    expect(frame(() => {}, { open }).activity).toBe("tokens")
    expect(frame(() => mark("exploration"), { open }).activity).toBe("exploration")
    expect(frame(() => {}, { open }).activity).toBe("other")
    expect(frame(() => {}, { open, at: { ...camera, x: 5 } }).activity).toBe("camera")
})
it("a troca de cena abre outra amostra até a cena aceitar ações", () => {
    profiler.show("a", 100)
    const first = frame(() => {})
    profiler.usable()
    const ready = frame(() => {})
    profiler.show("a", 100)
    const same = frame(() => {})
    profiler.show("b", 100)
    const other = frame(() => {})
    expect([first, ready, same, other].map(({ activity }) => activity)).toEqual(["opening", "other", "other", "opening"])
    expect(same.scene).toBe(first.scene)
    expect(other.scene).not.toBe(first.scene)
    expect(other.interval).toBeNull()
})
it("falha de quem recebe a medida não chega ao desenho", () => {
    observer.frame.mockImplementation(() => {
        throw new Error("amostra")
    })
    observer.dropped.mockImplementation(() => {
        throw new Error("perda")
    })
    expect(() => profiler.canvas()(camera)(surfaces)).not.toThrow()
    expect(stage("map", () => 7)).toBe(7)
})
it("conta as travessias ao WASM na etapa que as fez, sem mudar a resposta", () => {
    const core = createWasmCore(fakeExports()),
        points = [{ x: 0, y: 0 }, { x: 70, y: 0 }, { x: 70, y: 140 }],
        scale = { ...initialGrid, diagonal: "simple" } as const
    leave()
    const silent = core.measurement.path(scale, points)
    leave = profiler.enter()
    let answer: unknown
    const { bridge } = frame(() => stage("drawings", () => void (answer = core.measurement.path(scale, points))))
    expect(answer).toEqual(silent)
    expect([...bridge.keys()]).toEqual(["drawings"])
    expect(bridge.get("drawings")).toMatchObject({ sent: 48, received: 24 })
    expect(bridge.get("drawings")!.calls).toBeGreaterThan(0)
})
it("fora da mesa nada é medido", () => {
    leave()
    mark("tokens")
    expect(stage("map", () => checking(() => 3))).toBe(3)
    leave = profiler.enter()
    expect(frame(() => {}).activity).toBe("other")
})
it("o intervalo é só entre quadros do mesmo gesto: a troca de gesto e o redesenho sem gesto não entram no FPS", () => {
    const { zoom, drag, redraw } = gestures()
    zoom()
    expect(zoom(120).interval).toBe(5)
    // O zoom lento não é pausa do arraste que veio depois.
    expect(drag()).toMatchObject({ activity: "tokens", interval: null })
    expect(drag().interval).toBe(5)
    expect(redraw()).toMatchObject({ activity: "other", interval: null })
    expect(redraw().interval).toBeNull()
    expect(drag().interval).toBeNull()
})
it("mudar de qualidade no meio do gesto começa outra sequência", () => {
    const { pan } = gestures()
    pan()
    expect(pan().interval).toBe(5)
    profiler.holds({ tokens: 0, walls: 0, quality: "low" })
    expect(pan().interval).toBeNull()
})
it("ao zerar, nem o quadro já pedido, nem o intervalo, nem o anúncio anterior entram na amostra nova", () => {
    const open = profiler.canvas()
    mark("tokens")
    frame(() => spend(5), { open })
    mark("tokens")
    const asked = clock
    spend(300)
    profiler.restart()
    observer.frame.mockClear()
    spend(1)
    open(camera, asked)(surfaces)
    expect(observer.frame).not.toHaveBeenCalled()
    expect(observer.dropped).not.toHaveBeenCalled()
    expect(frame(() => spend(5), { open })).toMatchObject({ activity: "other", interval: null, waited: 0 })
})
it("diz quem trabalhou no quadro: ninguém, um motor ou os dois", () => {
    expect(frame(() => {}).kinds).toEqual({})
    expect(frame(() => profiler.operated("fog", "rust", 1)).kinds).toEqual({ fog: "rust" })
    expect(frame(() => {
        profiler.ran("fog", "rust")
        profiler.operated("fog", "classic", 1)
        profiler.operated("fog", "classic", 1)
    }).kinds).toEqual({ fog: "mixed" })
})
it("a conta que o Rust falhou e o clássico refez não é amostra de nenhum dos dois, no quadro e fora dele", () => {
    expect(frame(() => {
        profiler.ran("fog", "recovery")
        profiler.operated("fog", "recovery", 1)
        profiler.operated("fog", "classic", 1)
    }).kinds).toEqual({ fog: "recovery" })
    profiler.operated("collision", "recovery", 3)
    expect(observer.outside.mock.calls).toEqual([["collision", "recovery", 3]])
})
it("conta do motor para outra superfície não entra na amostra da mesa", () => {
    elsewhere(() => profiler.operated("map", "rust", 3))
    expect(observer.outside).not.toHaveBeenCalled()
    profiler.operated("map", "rust", 3)
    expect(observer.outside).toHaveBeenCalledOnce()
})
it("a medição não percorre os buffers das respostas, nem com a mesa aberta nem sem ela", () => {
    const core = createWasmCore(fakeExports()),
        side = 256 * 256 * 4,
        // Um bloco inteiro de lembrança.
        pixels = new Uint8ClampedArray(side).fill(200),
        mask = new Uint8ClampedArray(side).fill(255),
        read = (["values", "entries", "keys"] as const).map((name) => vi.spyOn(Object, name)),
        walked = () => read.some(({ mock }) => mock.calls.some(([value]) => ArrayBuffer.isView(value)))
    const answer = frame(() => stage("fog", () => void expect(core.fog.darken(pixels, mask)).toHaveLength(side)))
    expect(answer.bridge.get("fog")).toMatchObject({ sent: side * 2, received: side })
    expect(walked()).toBe(false)
    leave()
    core.fog.darken(pixels, mask)
    expect(walked()).toBe(false)
    leave = profiler.enter()
})
it("os objetos que uma capacidade abre continuam medidos", () => {
    const core = createWasmCore(fakeExports()),
        grid = { ...initialGrid, diagonal: "simple" } as const,
        lamp = { origin: { x: 5, y: 5 }, radius: 5, bright: 2, power: 1, color: [1, 1, 1], direction: 0, angle: 360 },
        trail = core.measurement.trail(grid),
        walls = core.collision.prepare([{ a: { x: 100, y: 0 }, b: { x: 100, y: 100 } }]),
        light = core.light.prepare([]),
        sight = core.sight.prepare([]),
        space = core.movement.open()
    for (const run of [
        () => trail.push({ x: 0, y: 0 }),
        () => walls.crosses({ x: 0, y: 50 }, { x: 200, y: 50 }),
        () => light.channels([lamp], [0, 0, 4, 4], 1),
        () => sight.area([{ ...lamp, dark: 0 }], [lamp], [0, 0, 4, 4], 1),
        () => space.clear(),
    ])
        expect(frame(() => stage("map", () => void run())).bridge.get("map")?.calls).toBeGreaterThan(0)
})
