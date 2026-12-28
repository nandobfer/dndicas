/** @vitest-environment happy-dom */
import { describe, it, expect, vi } from "vitest"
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
describe("ferramenta que continua ativa", () => {
    const e = new PointerEvent("pointermove", { shiftKey: true }),
        escape = () => new KeyboardEvent("keydown", { key: "Escape" })
    function setup(patch: Partial<ToolActions> = {}) {
        const a = {
            mode: "measure", options: { ...initialOptions, snap: false }, grid: initialGrid, style: defaults, drawKind: "line", drawings: [],
            begin: vi.fn(), update: vi.fn(), end: vi.fn(), commit: vi.fn(), edit: vi.fn(), editPreview: vi.fn(), selectDrawing: vi.fn(), clear: vi.fn(),
            canEdit: () => true, zoom: () => 1, blocked: false, ...patch,
        } as unknown as { -readonly [K in keyof ToolActions]: ToolActions[K] }
        const interaction = createToolInteraction(() => a)
        const drag = (from: number, to: number) => {
            const taken = interaction.tool.start({ x: from, y: 0 }, e)
            interaction.tool.move({ x: to, y: 0 }, e)
            interaction.tool.finish({ x: to, y: 0 }, e)
            return taken
        }
        return { a, drag, ...interaction }
    }
    it("mede e desenha duas vezes seguidas, cada gesto do próprio início", () => {
        const { a, drag } = setup()
        drag(0, 50)
        drag(200, 300)
        expect(vi.mocked(a.begin).mock.calls.map(([v]) => (v as { points: { x: number }[] }).points[0].x)).toEqual([0, 200])
        expect(a.end).toHaveBeenCalledTimes(2)
        a.mode = "draw"
        drag(0, 50)
        drag(200, 300)
        expect(vi.mocked(a.commit).mock.calls.map(([s]) => s.points.map((p) => p.x))).toEqual([[0, 50], [200, 300]])
    })
    it("Esc no meio cancela só o gesto, e o próximo funciona", () => {
        const { a, tool, drag } = setup({ mode: "draw" })
        tool.start({ x: 0, y: 0 }, e)
        tool.move({ x: 50, y: 0 }, e)
        expect(tool.key?.(escape())).toBe(true)
        tool.finish({ x: 50, y: 0 }, e)
        expect(a.commit).not.toHaveBeenCalled()
        expect(a.clear).not.toHaveBeenCalled()
        drag(10, 90)
        expect(a.commit).toHaveBeenCalledOnce()
    })
    it("Esc sem gesto limpa a seleção; em Mover, Selecionar ou com outro fluxo por cima, deixa passar", () => {
        const { a, tool } = setup({ mode: "draw" })
        expect(tool.key?.(escape())).toBe(true)
        expect(a.clear).toHaveBeenCalledOnce()
        for (const patch of [{ mode: "pan" }, { mode: "select" }, { mode: "draw", suspended: true }] as const) {
            Object.assign(a, patch)
            expect(tool.key?.(escape())).toBe(false)
        }
        expect(a.clear).toHaveBeenCalledOnce()
    })
    it("num salvamento curto retém o gesto sem agir; indisponível, cede à câmera", () => {
        const { a, drag, seed } = setup({ mode: "draw", hold: true })
        expect(drag(0, 50)).toBe(true)
        seed({ x: 0, y: 0 })
        expect(a.commit).not.toHaveBeenCalled()
        expect(a.begin).not.toHaveBeenCalled()
        a.blocked = true
        expect(drag(0, 50)).toBe(false)
    })
    it("o desenho começado antes do salvamento é gravado; a edição é descartada", () => {
        const { a, tool } = setup({ mode: "draw" })
        tool.start({ x: 0, y: 0 }, e)
        tool.move({ x: 50, y: 0 }, e)
        a.hold = true
        tool.finish({ x: 50, y: 0 }, e)
        expect(a.commit).toHaveBeenCalledOnce()
        const shape = vi.mocked(a.commit).mock.calls[0][0]
        Object.assign(a, { mode: "edit", hold: false, drawings: [{ id: "d", revision: 1, author: "m", shape }] })
        tool.start({ x: 25, y: 0 }, e)
        tool.move({ x: 25, y: 60 }, e)
        expect(a.editPreview).toHaveBeenCalled()
        a.hold = true
        tool.finish({ x: 25, y: 60 }, e)
        expect(a.edit).not.toHaveBeenCalled()
    })
    it("abrir o menu desfaz a medição iniciada por ele, e um gesto comum não", () => {
        const { a, tool, seed } = setup()
        seed({ x: 0, y: 0 })
        tool.interrupt?.()
        expect(a.end).toHaveBeenCalledOnce()
        tool.hover?.({ x: 90, y: 0 }, e)
        expect(a.update).not.toHaveBeenCalled()
    })
})
