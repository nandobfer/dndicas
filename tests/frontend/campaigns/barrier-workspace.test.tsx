/** @vitest-environment happy-dom */
import { expect, it, vi, afterEach } from "vitest"
import { cleanup, render, screen, fireEvent, act } from "@testing-library/react"
import { BarrierTools } from "@/features/campaigns/components/barriers/BarrierTools"
import type { Control } from "@/features/campaigns/components/maps/MapViewport"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { toolScope } from "@/features/campaigns/table/extensions"
import { newToken } from "@/features/campaigns/tokens/schema"
import { corridor } from "../../backend/campaigns/barrier-fixture"
afterEach(cleanup)
function setup(owner: boolean) {
    const scope = toolScope(),
        send = vi.fn(),
        graph = corridor(),
        door = graph.doors[0],
        control = {
            addTool: scope.add,
            register: () => () => {},
            camera: () => ({ zoom: 1 }),
            invalidate: vi.fn(),
            focus: vi.fn(),
        } as unknown as Control
    const items = ["Ana", "Bia"].map((name) => ({
        ...newToken({ kind: "npc", npcId: name, name }, name, 1, { x: 35, y: 35 }, 1),
        canMove: true,
        canFrame: false,
        color: "#fff",
    }))
    const view = {
        stamp: "s",
        enabled: true,
        graph: owner ? graph : undefined,
        doors: [{ ...door, a: { x: 105, y: 0 }, b: { x: 105, y: 70 } }],
    }
    render(
        <BarrierTools
            control={control}
            grid={initialGrid}
            active={owner}
            available
            disabled={false}
            exit={vi.fn()}
            send={send}
            view={view}
            history={vi.fn()}
            items={items}
            selection={[items[1]]}
        />,
    )
    const click = (y: number) =>
        act(() => {
            for (const type of ["pointerdown", "pointerup"]) scope.dispatch(new PointerEvent(type), { x: 105, y })
        })
    return { click, send, door }
}
it("oferece propriedades ao mestre e permite mudar a largura", () => {
    const { click, send } = setup(true)
    click(15)
    fireEvent.change(screen.getByLabelText("Largura (%)"), { target: { value: "25" } })
    fireEvent.click(screen.getByText("Aplicar vão"))
    const d = send.mock.calls[0][0].graph.doors[0]
    expect(d.end - d.start).toBeCloseTo(0.25)
    fireEvent.click(screen.getByText("Secreta"))
    expect(send.mock.calls.at(-1)![0].graph.doors[0].secret).toBe(true)
})
it("oferece só a operação ao jogador e prioriza o NPC selecionado", () => {
    const { click, send, door } = setup(false)
    click(35)
    expect(screen.queryByText("Secreta")).toBeNull()
    const first = screen.getAllByRole("button")[0]
    expect(first.textContent).toBe("Bia")
    fireEvent.click(first)
    expect(send).toHaveBeenCalledWith({
        action: "operate",
        door: door.id,
        stamp: "s",
        revision: 0,
        open: true,
        token: { id: "Bia", revision: 1 },
    })
})
