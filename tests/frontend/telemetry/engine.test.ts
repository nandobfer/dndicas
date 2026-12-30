/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { TableEngine } from "@/features/campaigns/engine/measurement"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { defaults } from "@/features/campaigns/drawings/schema"
import { createToolInteraction, type ToolActions } from "@/features/campaigns/tools/interaction"
import { initialOptions, type MeasureMode } from "@/features/campaigns/tools/measurements"
import type { Intent } from "@/features/campaigns/table/touch"

let engine: TableEngine, leave: () => void
beforeEach(() => {
    engine = new TableEngine(() => new Promise(() => {}))
    leave = engine.enter()
})
afterEach(() => leave())

const event = (intent?: Intent) => Object.assign(new PointerEvent("pointermove"), { intent })
function tools(mode: MeasureMode, over: Partial<ToolActions> = {}) {
    const actions = {
        mode: "measure", options: { ...initialOptions, mode }, snap: "free", grid: initialGrid, style: defaults, engine,
        zoom: () => 1, begin: vi.fn(), update: vi.fn(), end: vi.fn(), commit: vi.fn(), clear: vi.fn(), ...over,
    } as unknown as ToolActions
    return { ...createToolInteraction(() => actions), actions }
}
const counts = () => {
    const { started, finished, cancelled } = engine.usage.snapshot().classic
    return [started, finished, cancelled]
}
const at = (x: number) => ({ x, y: 0 })

it("a régua conta uma tentativa e uma conclusão, com qualquer número de movimentos", () => {
    const { tool } = tools("ruler")
    tool.start(at(0), event())
    for (let x = 1; x < 50; x++) tool.move(at(x), event())
    expect(counts()).toEqual([1, 0, 0])
    tool.finish(at(50), event())
    tool.finish(at(50), event())
    tool.cancel()
    expect(counts()).toEqual([1, 1, 0])
})
it("manter como desenho não cria outra medição", () => {
    const { tool, actions } = tools("ruler", { pinned: true })
    tool.start(at(0), event())
    tool.finish(at(50), event())
    expect(actions.commit).toHaveBeenCalledOnce()
    expect(counts()).toEqual([1, 1, 0])
})
it("Esc, clique parado e saída da mesa são cancelamentos", () => {
    const { tool } = tools("ruler")
    tool.start(at(0), event())
    tool.key?.(new KeyboardEvent("keydown", { key: "Escape" }))
    tool.start(at(0), event())
    tool.finish(at(0), event())
    tool.start(at(0), event())
    leave()
    expect(counts()).toEqual([3, 0, 3])
})
it("a trajetória no toque é uma medição só, do primeiro ponto até Concluir", () => {
    const { tool } = tools("path")
    for (const x of [0, 40, 90]) {
        tool.start(at(x), event("tap"))
        tool.finish(at(x), event("tap"))
    }
    expect(counts()).toEqual([1, 0, 0])
    tool.key?.(new KeyboardEvent("keydown", { key: "Enter" }))
    expect(counts()).toEqual([1, 1, 0])
})
it("Medir daqui conta uma vez", () => {
    const { tool, seed } = tools("ruler")
    seed(at(0))
    tool.hover?.(at(20), event())
    tool.start(at(30), event())
    tool.finish(at(40), event())
    expect(counts()).toEqual([1, 1, 0])
})
it("medição recebida e áreas não contam; Zerar limpa", () => {
    engine.shared(initialGrid, [at(0), at(70)])
    const cone = tools("cone").tool
    cone.start(at(0), event())
    cone.finish(at(50), event())
    expect(counts()).toEqual([0, 0, 0])
    const { tool } = tools("ruler")
    tool.start(at(0), event())
    engine.clear()
    tool.finish(at(50), event())
    expect(counts()).toEqual([0, 0, 0])
})
it("falha só da colisão não entra na conta da régua, e a contagem não leva dados da cena", () => {
    engine.usage.failure({ capabilities: ["collision"], fallback: true })
    engine.collisionUsage.failure({ capabilities: ["collision"], fallback: true })
    engine.collisionUsage.failure({ capabilities: ["grid"], fallback: true })
    expect(engine.usage.snapshot()).toMatchObject({ failures: 0, fallbacks: 0 })
    expect(engine.collisionUsage.snapshot()).toEqual({ compared: 0, diverged: 0, failures: 1, fallbacks: 1 })
    engine.clear()
    expect(engine.collisionUsage.snapshot().failures).toBe(0)
})
it("falha ao carregar conta uma vez para os dois recursos e não é retorno ao clássico", async () => {
    leave()
    engine = new TableEngine(async () => {
        throw new Error("offline")
    })
    leave = engine.enter()
    await Promise.all([engine.runtime.request(), engine.runtime.request()])
    expect(engine.usage.snapshot()).toMatchObject({ failures: 1, fallbacks: 0 })
})
