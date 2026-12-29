/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import * as geometry from "@/features/campaigns/maps/geometry"
import { TableEngine } from "@/features/campaigns/engine/measurement"
import { classicCore } from "@/features/campaigns/engine/classic"
import { initialGrid, type Grid } from "@/features/campaigns/maps/schema"
import { defaults } from "@/features/campaigns/drawings/schema"
import { createToolInteraction, type ToolActions } from "@/features/campaigns/tools/interaction"
import { evaluateMeasurement, initialOptions, measurePath, type MeasureMode } from "@/features/campaigns/tools/measurements"
import type { Visual } from "@/features/campaigns/tools/schema"
import { snapPoint } from "@/features/campaigns/tools/snapping"
import { setEnginePreference } from "@/features/vtt-engine/preferences"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import type { EngineCore } from "@/features/vtt-engine/contracts"
import { fakeExports } from "../../backend/vtt-engine/fake-wasm"

const grid: Grid = { ...initialGrid, x: 13, y: -7, rotation: 32, diagonal: "alternating" }
const pointer = (init: PointerEventInit = {}) => new PointerEvent("pointermove", init)
const key = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init)
let engine: TableEngine, leave: () => void, load: ReturnType<typeof vi.fn<() => Promise<EngineCore>>>

function mount(patch: Record<string, unknown> = {}) {
    load = vi.fn(async () => createWasmCore(fakeExports(patch)))
    engine = new TableEngine(load)
    leave = engine.enter()
}
/** A ferramenta Medir, com o motor ligado, e a última prévia medida como o Canvas a mede. */
function measure(mode: MeasureMode, over: Partial<ToolActions> = {}) {
    let visual: Visual | undefined
    const commit = vi.fn(),
        show = (v: Visual) => {
            visual = v
            engine.preview(v)
            paint()
        }
    const actions = {
        mode: "measure", options: { ...initialOptions, mode, snap: true }, snap: "center", grid, style: defaults, engine,
        zoom: () => 1, begin: show, update: show, end: vi.fn(), commit, clear: vi.fn(), ...over,
    } as unknown as ToolActions
    const label = () => {
        if (visual?.kind !== "measure") throw new Error("sem medição")
        return evaluateMeasurement(actions.grid, visual.points, visual.options, 0, engine.live)
    }
    /** O que o Canvas faz com a prévia local a cada redesenho. */
    const paint = () => {
        engine.paint(visual)
        label()
    }
    const points = () => (visual?.kind === "measure" ? visual.points : [])
    return { ...createToolInteraction(() => actions), actions, commit, label, paint, points }
}
beforeEach(() => {
    localStorage.clear()
    setEnginePreference("grid", "auto")
    setEnginePreference("measurement", "auto")
    mount()
})
afterEach(() => leave())

const route = [{ x: 20, y: 30 }, { x: 260, y: 170 }, { x: 410, y: 520 }, { x: 90, y: 640 }]

it("a mesma trajetória dá o mesmo resultado depois de trocar de motor na grade rotacionada", async () => {
    const walk = () => {
        const { tool, points, label } = measure("path")
        tool.start(route[0], pointer())
        for (const p of route.slice(1)) {
            tool.move(p, pointer())
            tool.key?.(key({ code: "KeyF" }))
        }
        const result = { points: points(), value: label().value, labels: label().labels.map((l) => l.text) }
        tool.finish(route[3], pointer())
        return result
    }
    setEnginePreference("grid", "classic")
    setEnginePreference("measurement", "classic")
    const classic = walk()
    expect(load).not.toHaveBeenCalled()
    setEnginePreference("grid", "rust")
    setEnginePreference("measurement", "rust")
    await engine.runtime.request()
    const rust = walk()
    expect(engine.runtime.snapshot()).toMatchObject({ grid: { effective: "rust" }, measurement: { effective: "rust" } })
    expect(rust.labels).toEqual(classic.labels)
    expect(rust.value).toBeCloseTo(classic.value!, 6)
    rust.points.forEach((p, i) => {
        expect(p.x).toBeCloseTo(classic.points[i].x, 6)
        expect(p.y).toBeCloseTo(classic.points[i].y, 6)
    })
})

it("a conta incremental acompanha vértices incluídos e removidos", async () => {
    await engine.runtime.request()
    const { tool, points, label } = measure("path", { snap: "free" }),
        exact = () => expect(label().value).toBeCloseTo(measurePath(grid, points()).total, 6)
    tool.start(route[0], pointer())
    for (const p of route.slice(1)) {
        tool.move(p, pointer())
        exact()
        tool.key?.(key({ code: "KeyF" }))
        exact()
    }
    tool.key?.(key({ key: "Backspace" }))
    exact()
    tool.key?.(key({ key: "Backspace" }))
    tool.move({ x: 700, y: -40 }, pointer())
    exact()
})

it("a falha no meio do gesto conserva os pontos e segue no clássico", async () => {
    let broken = false
    leave()
    const base = fakeExports() as unknown as Record<string, (x: number, y: number) => number>
    // O estado do binário de mentira é um só: as funções vêm todas do mesmo.
    mount({ ...base, meridiano_trail_reach: (x: number, y: number) => {
        if (broken) throw new Error("trap")
        return base.meridiano_trail_reach(x, y)
    } })
    await engine.runtime.request()
    const { tool, points, label } = measure("path", { snap: "free" })
    tool.start(route[0], pointer())
    tool.move(route[1], pointer())
    tool.key?.(key({ code: "KeyF" }))
    broken = true
    tool.move(route[2], pointer())
    expect(points()).toEqual(route.slice(0, 3))
    expect(label().value).toBeCloseTo(measurePath(grid, route.slice(0, 3)).total, 9)
    tool.finish(route[2], pointer())
    expect(engine.runtime.snapshot()).toMatchObject({ measurement: { phase: "failed", reason: "execution" }, grid: { phase: "ready" } })
    // Aberta no Rust e concluída no clássico: nem medição perdida, nem conclusão do Rust.
    expect(engine.usage.snapshot()).toEqual({
        rust: { started: 1, finished: 0, recovered: 1, cancelled: 0 },
        classic: { started: 0, finished: 0, recovered: 0, cancelled: 0 },
        failures: 1,
        fallbacks: 1,
    })
})

it("Shift, Livre e mapa sem grade não encaixam nem usam o motor", async () => {
    await engine.runtime.request()
    const p = { x: 33, y: 47 }
    expect(engine.snap(grid, p, "center", 1, true)).toEqual(p)
    expect(engine.snap(grid, p, "free", 1)).toEqual(p)
    expect(engine.snap({ ...grid, enabled: false }, p, "center", 1)).toEqual(snapPoint({ ...grid, enabled: false }, p, "center", 1))
    expect(engine.runtime.snapshot().grid.effective).toBeNull()
    const { tool, points } = measure("ruler")
    tool.start(p, pointer({ shiftKey: true }))
    expect(points()[0]).toEqual(p)
})

it("sem grade, a régua continua calibrada", async () => {
    await engine.runtime.request()
    const open = { ...grid, enabled: false }, ends = [{ x: 0, y: 0 }, { x: 300, y: 400 }]
    expect(engine.live(open, ends).total).toBeCloseTo(measurePath(open, ends).total, 9)
})

it("valor inválido segue pela função clássica, sem derrubar o motor", async () => {
    await engine.runtime.request()
    engine.snap(grid, { x: NaN, y: 0 }, "center", 1)
    engine.live(grid, [{ x: 0, y: 0 }, { x: Infinity, y: 0 }])
    expect(engine.runtime.snapshot()).toMatchObject({ grid: { phase: "ready" }, measurement: { phase: "ready" } })
})

it("áreas usam só o encaixe do motor", async () => {
    await engine.runtime.request()
    const { tool } = measure("cone")
    tool.start(route[0], pointer())
    tool.move(route[1], pointer())
    tool.finish(route[1], pointer())
    expect(engine.runtime.snapshot()).toMatchObject({ grid: { effective: "rust" }, measurement: { effective: null } })
    expect(engine.usage.snapshot().rust.started).toBe(0)
})

it("o desenho sem o motor da mesa mede como antes", () => {
    const ends = [route[0], route[1]], options = { ...initialOptions, mode: "ruler" as const }
    expect(evaluateMeasurement(grid, ends, options)).toEqual(evaluateMeasurement(grid, ends, options, 0, (g, p) => {
        const { segments, total } = classicCore.measurement.path(g, p)
        return { segments: segments.map((length, i) => ({ a: p[i], b: p[i + 1], length })), total }
    }))
})

it("o clássico mede só o trecho novo, e a falha depois de muitos vértices refaz a trajetória numa passagem", async () => {
    let broken = false
    leave()
    // Contas próprias, para o binário de mentira não usar a função contada.
    const reach = vi.fn(() => {
        if (broken) throw new Error("trap")
        return 1
    })
    mount({ meridiano_trail_push: () => 1, meridiano_trail_clear: () => 1, meridiano_trail_reach: reach })
    setEnginePreference("measurement", "classic")
    const spy = vi.spyOn(geometry, "worldToGrid"),
        cost = (run: () => void) => {
            spy.mockClear()
            run()
            return spy.mock.calls.length
        }
    const points = Array.from({ length: 100 }, (_, i) => ({ x: i * 37, y: (i % 7) * 53 })),
        expected = measurePath(grid, points)
    const single = cost(() => measurePath(grid, points))
    expect(single).toBeGreaterThan(0)

    engine.begin("path")
    engine.live(grid, points)
    const tip = [...points.slice(0, -1), { x: 9, y: 9 }]
    expect(cost(() => engine.live(grid, tip))).toBeLessThanOrEqual(single / 50)
    engine.end({ grid, points: tip })

    setEnginePreference("measurement", "rust")
    await engine.runtime.request()
    engine.begin("path")
    engine.live(grid, tip.slice())
    expect(engine.runtime.snapshot().measurement).toMatchObject({ phase: "ready", effective: "rust" })
    broken = true
    let result: ReturnType<typeof measurePath> | undefined
    expect(cost(() => (result = engine.live(grid, points.slice())))).toBeLessThanOrEqual(single)
    expect(result).toEqual(expected)
    spy.mockRestore()
})

it("os quadros vão para o motor que trabalhou, e não para o que está escolhido", async () => {
    setEnginePreference("measurement", "classic")
    await engine.runtime.request()
    const draws = () => {
        const { frames } = engine.diagnostics.snapshot()
        return Object.fromEntries(Object.entries(frames).map(([mix, f]) => [mix, f.draws?.count ?? 0]))
    }
    const { tool } = measure("ruler", { snap: "free" })
    tool.start(route[0], pointer())
    tool.move(route[1], pointer())
    engine.diagnostics.frame(2)
    expect(draws()).toEqual({ classic: 1, rust: 0, mixed: 0, none: 0 })
    tool.finish(route[1], pointer())

    // Shift no meio: o encaixe sai e volta.
    const snapped = measure("ruler").tool
    snapped.start(route[0], pointer())
    snapped.move(route[1], pointer())
    engine.diagnostics.frame(2)
    snapped.move(route[2], pointer({ shiftKey: true }))
    engine.diagnostics.frame(2)
    snapped.finish(route[2], pointer())
    expect(draws()).toEqual({ classic: 2, rust: 0, mixed: 1, none: 0 })

    const cone = measure("cone")
    cone.tool.start(route[0], pointer())
    engine.diagnostics.frame(2)
    cone.actions.snap = "free"
    cone.tool.move(route[1], pointer())
    engine.diagnostics.frame(2)
    cone.tool.finish(route[1], pointer())
    expect(draws()).toEqual({ classic: 2, rust: 1, mixed: 1, none: 1 })
})

it("só o quadro que mostra o movimento conta, com redesenhos de outra origem no meio", () => {
    vi.useFakeTimers()
    try {
        setEnginePreference("measurement", "classic")
        const { tool, paint } = measure("ruler", { snap: "free" }),
            classic = () => engine.diagnostics.snapshot().frames.classic,
            redraw = (ms: number) => {
                vi.advanceTimersByTime(ms)
                paint()
                engine.diagnostics.frame(2)
            }
        tool.start(route[0], pointer())
        tool.move(route[1], pointer())
        engine.diagnostics.frame(2)
        // Um ping animado redesenha a mesa com a ponta parada, ainda antes do repouso.
        redraw(20)
        redraw(20)
        expect(engine.diagnostics.snapshot().moving).toBe(true)
        expect(classic()).toMatchObject({ draws: { count: 1 }, intervals: null })
        // O ponteiro andou, mas a prévia nova ainda não chegou ao Canvas: o quadro mostra a régua antiga.
        engine.aim(grid, route[2], "free", 1)
        redraw(5)
        expect(classic().draws?.count).toBe(1)
        tool.move(route[2], pointer())
        engine.diagnostics.frame(2)
        expect(classic()).toMatchObject({ draws: { count: 2 }, intervals: { count: 1, worst: 45 } })
        expect(engine.diagnostics.snapshot().frames.none.draws).toBeNull()
    } finally {
        engine.end()
        vi.useRealTimers()
    }
})

it("vértice posto ou tirado sem mover a ponta vale um quadro próprio, sem o encaixe do movimento anterior", async () => {
    setEnginePreference("grid", "classic")
    await engine.runtime.request()
    vi.useFakeTimers()
    try {
        const { tool, points, paint } = measure("path"),
            draws = () => {
                const { mixed, rust } = engine.diagnostics.snapshot().frames
                return [mixed.draws?.count ?? 0, rust.draws?.count ?? 0]
            },
            redraw = () => {
                vi.advanceTimersByTime(10)
                paint()
                engine.diagnostics.frame(2)
            }
        tool.start(route[0], pointer())
        tool.move(route[1], pointer())
        engine.diagnostics.frame(2)
        expect(draws()).toEqual([1, 0])
        tool.key?.(key({ code: "KeyF" }))
        engine.diagnostics.frame(2)
        expect(draws()).toEqual([1, 1])
        redraw()
        expect(draws()).toEqual([1, 1])
        tool.move(route[2], pointer())
        engine.diagnostics.frame(2)
        expect(draws()).toEqual([2, 1])

        tool.key?.(key({ key: "Backspace" }))
        expect(points()).toHaveLength(2)
        engine.diagnostics.frame(2)
        expect(draws()).toEqual([2, 2])
        redraw()
        expect(draws()).toEqual([2, 2])

        // Com a amostra já em repouso, a tecla abre outra, e o tempo parado não vira intervalo.
        tool.key?.(key({ code: "KeyF" }))
        engine.diagnostics.frame(2)
        vi.advanceTimersByTime(5000)
        expect(engine.diagnostics.snapshot().moving).toBe(false)
        tool.key?.(key({ key: "Backspace" }))
        engine.diagnostics.frame(2)
        expect(draws()).toEqual([2, 4])
        expect(engine.diagnostics.snapshot().frames.rust.pauses).toBe(0)
    } finally {
        engine.end()
        vi.useRealTimers()
    }
})

it("no toque, só conta quadro o que muda a trajetória: nem pinça nem soltar, inclusive com os 128 pontos", async () => {
    await engine.runtime.request()
    vi.useFakeTimers()
    try {
        const { tool, points, paint, actions } = measure("path"),
            update = vi.spyOn(actions, "update"),
            touch = (intent: "tap" | "drag") => Object.assign(pointer(), { intent }),
            /** Quadros contados por esta ação, com um redesenho depois dela. */
            counted = (act: () => unknown) => {
                const total = () => engine.diagnostics.snapshot().frames.rust.draws?.count ?? 0,
                    before = total()
                act()
                engine.diagnostics.frame(2)
                vi.advanceTimersByTime(10)
                paint()
                engine.diagnostics.frame(2)
                return total() - before
            }
        tool.start(route[0], touch("tap"))
        tool.finish(route[0], touch("tap"))
        // Ponta solta: a pinça a retira, e isso muda a trajetória.
        expect(counted(() => tool.start(route[1], touch("drag")))).toBe(1)
        expect(counted(() => tool.pause?.())).toBe(1)
        expect(counted(() => tool.pause?.())).toBe(0)
        expect(counted(() => tool.start(route[1], touch("drag")))).toBe(1)
        expect(counted(() => tool.move(route[2], touch("drag")))).toBe(1)
        expect(counted(() => tool.finish(route[2], touch("drag")))).toBe(0)

        for (let i = points().length; i < 128; i++) {
            tool.start(route[(i + 1) % 4], touch("tap"))
            tool.finish(route[(i + 1) % 4], touch("tap"))
        }
        engine.diagnostics.frame(2)
        const full = structuredClone(points())
        expect(full).toHaveLength(128)
        expect(counted(() => tool.start({ x: 700, y: 700 }, touch("drag")))).toBe(0)
        expect(counted(() => tool.move({ x: 800, y: 700 }, touch("drag")))).toBe(0)
        update.mockClear()
        expect(counted(() => tool.pause?.())).toBe(0)
        // A prévia segue publicada: é ela que renova o prazo de quem está vendo.
        expect(update).toHaveBeenCalledOnce()
        expect(points()).toEqual(full)
    } finally {
        engine.end()
        vi.useRealTimers()
    }
})

it("o marcador sob o ponteiro não carrega o Rust, mas o usa quando está pronto", async () => {
    engine.hover(grid, route[0], "center", 1)
    expect(load).not.toHaveBeenCalled()
    expect(engine.runtime.snapshot().grid).toMatchObject({ phase: "idle", effective: "classic" })
    measure("ruler").tool.start(route[0], pointer())
    expect(load).toHaveBeenCalledOnce()
    engine.end()
    await engine.runtime.request()
    engine.hover(grid, route[0], "center", 1)
    expect(engine.runtime.snapshot().grid.effective).toBe("rust")
})
