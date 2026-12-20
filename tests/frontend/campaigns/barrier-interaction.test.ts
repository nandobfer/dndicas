/** @vitest-environment happy-dom */
import { expect, it, vi } from "vitest"
import { barrierInteraction, type Inputs } from "@/features/campaigns/barriers/interaction"
import { emptyGraph, type Graph } from "@/features/campaigns/barriers/schema"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { corridor } from "../../backend/campaigns/barrier-fixture"
import { toolScope } from "@/features/campaigns/table/extensions"

function setup(graph: Graph = emptyGraph()) {
    const save = vi.fn(),
        inputs: Inputs = {
            grid: initialGrid,
            mode: "Parede",
            view: { graph, stamp: "", enabled: false, doors: [] },
            save,
            select: vi.fn(),
            selected: "",
            remove: vi.fn(),
            error: vi.fn(),
            exit: vi.fn(),
            history: vi.fn(),
            disabled: false,
            operate: vi.fn(),
        }
    const editor = barrierInteraction(
            () => inputs,
            () => 1,
            vi.fn(),
        ),
        scope = toolScope()
    scope.add(editor.tool)
    const click = (x: number, y: number, toX = x, toY = y) => {
        scope.dispatch(new PointerEvent("pointerdown", { shiftKey: true }), { x, y })
        scope.dispatch(new PointerEvent("pointerup", { shiftKey: true }), { x: toX, y: toY })
    }
    const key = (key: string, ctrlKey = false) => scope.key(new KeyboardEvent("keydown", { key, ctrlKey }))
    return { inputs, click, key, save, editor, scope }
}
it.each([false, true])("desloca o segmento inteiro com encaixe e permite suspender com Shift=%s", (shiftKey) => {
    const { inputs, click, key, save } = setup()
    click(0, 0)
    click(70, 0)
    click(70, 70)
    key("Enter")
    const drag = setup(save.mock.calls[0][0])
    drag.inputs.mode = "Selecionar"
    drag.inputs.grid = { ...inputs.grid, enabled: true }
    drag.scope.dispatch(new PointerEvent("pointerdown"), { x: 25, y: 0 })
    drag.scope.dispatch(new PointerEvent("pointerup", { shiftKey }), { x: 25, y: 137 })
    const g: Graph = drag.save.mock.calls[0][0]
    const y = shiftKey ? 137 : 140
    expect(g.vertices.find((v) => v.id === g.walls[0].a)).toMatchObject({ x: 0, y })
    expect(g.vertices.find((v) => v.id === g.walls[1].a)).toMatchObject({ x: 70, y })
    expect(g.walls[0].b).toBe(g.walls[1].a)
})
it("conecta a ponta arrastada ao vértice próximo sem deformar o segmento", () => {
    const { click, key, save } = setup()
    click(10, 10)
    click(55, 10)
    key("Enter")
    const graph: Graph = save.mock.calls[0][0]
    const other = setup(graph)
    other.click(120, 125)
    other.click(120, 165)
    other.key("Enter")
    const drag = setup(other.save.mock.calls[0][0])
    drag.inputs.mode = "Selecionar"
    drag.scope.dispatch(new PointerEvent("pointerdown"), { x: 25, y: 10 })
    drag.scope.dispatch(new PointerEvent("pointerup"), { x: 132, y: 123 })
    const g: Graph = drag.save.mock.calls[0][0]
    expect(g.vertices).toHaveLength(3)
    expect(g.walls[0].a).toBe(g.walls[1].a)
    expect(g.vertices.find((v) => v.id === g.walls[0].b)).toMatchObject({ x: 165, y: 125 })
})
it("transfere o arraste sobre o ícone para o token e só opera no clique", () => {
    const { inputs, scope, click } = setup()
    inputs.mode = undefined
    inputs.view.doors = [{ id: "d", a: { x: 0, y: 0 }, b: { x: 0, y: 70 }, revision: 1, open: false, locked: false }]
    const start = vi.fn(() => true),
        finish = vi.fn()
    scope.add({ tokenAt: () => true, start, finish, move: vi.fn(), cancel: vi.fn() })
    click(0, 35, 100, 35)
    expect(start.mock.calls).toHaveLength(1)
    expect(finish).toHaveBeenCalledWith({ x: 100, y: 35 }, expect.anything())
    expect(inputs.operate).not.toHaveBeenCalled()
    click(0, 35)
    expect(inputs.operate).toHaveBeenCalledOnce()
    click(12, 35, 14, 35)
    expect(inputs.operate).toHaveBeenCalledOnce()
    start.mockClear()
    scope.dispatch(new PointerEvent("pointerdown"), { x: 0, y: 35 })
    scope.dispatch(new PointerEvent("pointermove"), { x: 30, y: 35 })
    scope.dispatch(new PointerEvent("pointerup"), { x: 0, y: 35 })
    expect(start).toHaveBeenCalledWith({ x: 0, y: 35 }, expect.anything())
    expect(inputs.operate).toHaveBeenCalledOnce()
})
it("fecha um contorno em uma alteração e preserva vértices compartilhados", () => {
    const { click, save, key } = setup()
    click(0, 0)
    click(50, 0)
    click(50, 50)
    key("Backspace")
    click(0, 50)
    click(0, 0)
    expect(save).toHaveBeenCalledOnce()
    const g = save.mock.calls[0][0] as Graph
    expect(g.vertices).toHaveLength(3)
    expect(g.walls[2].b).toBe(g.walls[0].a)
    const drag = setup(g)
    drag.inputs.mode = "Selecionar"
    drag.click(0, 0, 10, 10)
    expect(drag.save.mock.calls[0][0].vertices).toContainEqual(expect.objectContaining({ x: 10, y: 10, id: g.walls[0].a }))
})
it("cancela o rascunho, termina com Enter e encaminha o histórico", () => {
    const { click, key, save, inputs } = setup()
    click(1, 1)
    click(40, 40)
    key("Escape")
    expect(save).not.toHaveBeenCalled()
    click(0, 0)
    click(1, 20)
    key("Enter")
    expect(save).toHaveBeenCalledOnce()
    key("z", true)
    key("y", true)
    expect(inputs.history).toHaveBeenCalledWith("undo")
    expect(inputs.history).toHaveBeenCalledWith("redo")
})
it("projeta o arraste da porta no segmento hospedeiro", () => {
    const graph = corridor()
    graph.doors = []
    const { click, save, inputs } = setup(graph)
    inputs.mode = "Porta"
    click(101, 70, 130, 0)
    expect(save.mock.calls[0][0].doors[0]).toMatchObject({
        wall: graph.walls[0].id,
        start: 1 / 3,
        end: 2 / 3,
        locked: false,
        secret: false,
        open: false,
    })
})
