/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { createToolInteraction, type ToolActions } from "@/features/campaigns/tools/interaction"
import { evaluateMeasurement, initialOptions } from "@/features/campaigns/tools/measurements"
import { gestureBody } from "@/features/campaigns/tools/schema"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { defaults } from "@/features/campaigns/drawings/schema"
it("fixa a trajetória com as opções e pontos antes de encerrar a prévia", () => {
    const commit = vi.fn(), end = vi.fn()
    const options = {...initialOptions, mode: "path", snap: false}
    const {tool} = createToolInteraction(() => ({mode: "measure", pinned: true, options, grid: initialGrid, style: defaults, zoom: () => 1, begin: vi.fn(), update: vi.fn(), commit, end} as unknown as ToolActions))
    const e = new PointerEvent("pointermove"), points = [0, 50, 100].map(x => ({x, y: 5}))
    tool.start(points[0], e)
    tool.move(points[1], e)
    tool.key?.(new KeyboardEvent("keydown", {code: "KeyF"}))
    tool.finish(points[2], e)
    expect(commit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({kind: "measure", points, options}))
    expect(commit.mock.invocationCallOrder[0]).toBeLessThan(end.mock.invocationCallOrder[0])
})
it.each(["cone", "radius"])("envia direção válida para %s de 3.000 m", (mode) => {
    const update = vi.fn()
    const { tool } = createToolInteraction(() => ({
        mode: "measure", grid: initialGrid, options: { ...initialOptions, mode, range: 3000, snap: false },
        begin: vi.fn(), update, zoom: () => 1,
    } as unknown as ToolActions))
    const e = new PointerEvent("pointermove"), cursor = { x: 170, y: 100 }
    tool.start({ x: 100, y: 100 }, e)
    tool.move(cursor, e)
    const visual = update.mock.lastCall![0]
    gestureBody.parse({ session: crypto.randomUUID(), sequence: 1, visual })
    expect(visual.points[1]).toEqual(cursor)
    expect(evaluateMeasurement(initialGrid, visual.points, visual.options).value).toBeCloseTo(3000)
})
it("preserva a ponta do traço de ida e volta na prévia e na gravação", () => {
    const update = vi.fn(), commit = vi.fn()
    const { tool } = createToolInteraction(() => ({
        mode: "draw", drawKind: "pen", grid: initialGrid, style: defaults, zoom: () => 1,
        begin: vi.fn(), update, end: vi.fn(), commit,
    } as unknown as ToolActions))
    const e = new PointerEvent("pointermove", { shiftKey: true }), points = [0, 100, 50].map(x => ({ x, y: 0 }))
    tool.start(points[0], e)
    tool.move(points[1], e)
    tool.move(points[2], e)
    expect(update.mock.lastCall![0].shape.points).toEqual(points)
    tool.finish(points[2], e)
    expect(commit.mock.lastCall![0].points).toEqual(points)
})
it("F fixa o ponto e Backspace remove apenas o vértice intermediário", () => {
    const update = vi.fn(),
        end = vi.fn(),
        commit = vi.fn(),
        a = {
            mode: "measure",
            options: { ...initialOptions, mode: "path", snap: false },
            grid: initialGrid,
            style: defaults,
            drawKind: "line",
            begin: vi.fn(),
            update,
            end,
            commit,
            zoom: () => 1,
        } as unknown as ToolActions
    const { tool } = createToolInteraction(() => a),
        e = new PointerEvent("pointermove", { shiftKey: true }),
        p = { x: 5, y: 3 },
        q = { x: 8, y: 8 }
    tool.start(p, e)
    tool.move({ x: 6, y: 6 }, e)
    tool.key?.(new KeyboardEvent("keydown", { code: "KeyF" }))
    tool.move(q, e)
    tool.key?.(new KeyboardEvent("keydown", { key: "Backspace" }))
    expect(update.mock.lastCall?.[0].points).toEqual([p, q])
    tool.cancel()
    expect(end).toHaveBeenCalledOnce()
    a.mode = "draw"
    tool.start(p, e)
    tool.move(q, e)
    tool.cancel()
    expect(commit).not.toHaveBeenCalled()
    tool.start(p, e)
    tool.finish(q, e)
    expect(commit).toHaveBeenCalledOnce()
})
