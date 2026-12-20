/** @vitest-environment happy-dom */
import { expect, it, vi } from "vitest"
import { tokenTool } from "@/features/campaigns/tokens/interaction"
import { newToken } from "@/features/campaigns/tokens/schema"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { latestBoard, pendingBoard } from "@/features/campaigns/tokens/reconciliation"

const t = {
    ...newToken({ kind: "npc", npcId: "n", name: "Luz" }, "a", 1, { x: 35, y: 35 }, 1),
    color: "#ffffff",
    canMove: true,
    canFrame: false,
}
function setup() {
    const actions = {
        stamp: "inicial",
        items: [t],
        selected: [t],
        grid: initialGrid,
        owner: false,
        blocked: false,
        pan: false,
        select: vi.fn(),
        send: vi.fn(),
        commit: vi.fn(),
        escape: vi.fn(),
        shortcut: vi.fn(),
        warnPath: vi.fn(),
    }
    const tool = tokenTool(() => actions, vi.fn(), () => 1)
    tool.tool.start({ x: 40, y: 40 }, new PointerEvent("pointerdown"))
    const move = (x: number, y: number) => tool.tool.move({ x, y }, new PointerEvent("pointermove", { shiftKey: true }))
    return { ...tool, actions, move }
}
it("desenha a intenção, conserva a posição autorizada e permite contornar no mesmo arraste", () => {
    const { actions, state, tool, move, movement, obstructed } = setup()
    move(60, 40)
    expect(state.local).toEqual([])
    movement({ x: 20, y: 0 }, 1)
    move(180, 40)
    movement()
    expect(obstructed()).toBe(true)
    expect(state.local[0].position).toEqual({ x: 55, y: 35 })
    expect(state.destination[0].position).toEqual({ x: 175, y: 35 })
    move(60, 210)
    move(180, 210)
    tool.finish({ x: 180, y: 40 }, new PointerEvent("pointerup", { shiftKey: true }))
    expect(actions.commit.mock.calls[0][0]).toMatchObject({
        stamp: "inicial",
        position: { x: 175, y: 35 },
        path: [{ x: 20, y: 0 }, { x: 20, y: 170 }, { x: 140, y: 170 }, { x: 140, y: 0 }],
    })
})
it("invalida a captura se o mestre muda a geometria e recusa percurso truncado", () => {
    const { actions, tool, move, stale } = setup()
    move(41, 50)
    actions.stamp = "alterada"
    expect(stale()).toBe(true)
    tool.cancel()
    const other = setup()
    for (let x = 0; x < 910; x++) other.move(x, 60)
    other.tool.finish({ x: 100, y: 60 }, new PointerEvent("pointerup"))
    expect(other.actions.warnPath).toHaveBeenCalledOnce()
    expect(other.actions.commit).not.toHaveBeenCalled()
})
it("uma resposta tardia não revela uma porta novamente nem antecipa a posição pendente", () => {
    const board = { sequence: 5, version: 1, revision: 1, conflicts: [], items: [t], barriers: { stamp: "nova", enabled: false, doors: [] } }
    const old = { ...board, sequence: 4, barriers: { ...board.barriers, stamp: "antiga" } }
    expect(latestBoard(board, old).barriers).toEqual(board.barriers)
    const pending = pendingBoard(board, { action: "move", stamp: "nova", targets: [{ id: "a", revision: 1 }], position: { x: 300, y: 0 }, free: true })
    expect(pending?.items[0].position).toEqual(t.position)
})
