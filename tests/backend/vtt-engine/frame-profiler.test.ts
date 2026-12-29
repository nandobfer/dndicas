/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Composed } from "@/features/campaigns/maps/composition"
import { checking, FrameProfiler, mark, stage, type FrameRecord } from "@/features/campaigns/engine/frame-profiler"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { fakeExports } from "./fake-wasm"

let clock = 0,
    leave: () => void,
    profiler: FrameProfiler
const observer = { frame: vi.fn<(record: FrameRecord) => void>(), outside: vi.fn(), native: vi.fn(), dropped: vi.fn(), overhead: vi.fn() },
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
it("o repouso não vira pausa, mas a página travada com um quadro pedido vira", () => {
    const open = profiler.canvas()
    expect(frame(() => spend(5), { open }).interval).toBeNull()
    expect(frame(() => spend(5), { open, waited: 700 }).interval).toBe(705)
    spend(5000)
    expect(frame(() => spend(5), { open }).interval).toBeNull()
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
