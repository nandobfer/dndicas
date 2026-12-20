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
    return { inputs, click, key, save, editor }
}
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
