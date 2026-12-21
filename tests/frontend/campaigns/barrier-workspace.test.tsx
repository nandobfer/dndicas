/** @vitest-environment happy-dom */
import { expect, it, vi, afterEach } from "vitest"
import { cleanup, render, screen, fireEvent, act, waitFor } from "@testing-library/react"
import { BarrierTools } from "@/features/campaigns/components/barriers/BarrierTools"
import type { Control } from "@/features/campaigns/components/maps/MapViewport"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { toolScope } from "@/features/campaigns/table/extensions"
import { newToken } from "@/features/campaigns/tokens/schema"
import { corridor } from "../../backend/campaigns/barrier-fixture"
import { toast } from "sonner"
afterEach(cleanup)
vi.mock("sonner", () => ({ toast: { info: vi.fn(), error: vi.fn() } }))
function setup(owner: boolean, x = 35, canMove = true, locked = false, pendingMap = false) {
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
        ...newToken({ kind: "npc", npcId: name, name }, name, 1, { x, y: 35 }, 1),
        canMove,
        canFrame: false,
        color: "#fff",
    }))
    const view = {
        pendingMap,
        stamp: "s",
        enabled: true,
        graph: owner ? graph : undefined,
        doors: [{ ...door, locked, a: { x: 105, y: 0 }, b: { x: 105, y: 70 } }],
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
it.each([true, false])("silencia apenas distância, controle=%s", (canMove) => {
    vi.clearAllMocks()
    const { click, send } = setup(false, 400, canMove)
    click(35)
    expect(send).not.toHaveBeenCalled()
    expect(toast.info).toHaveBeenCalledTimes(canMove ? 0 : 1)
    expect(toast.error).not.toHaveBeenCalled()
})
it("preserva o aviso de tranca mesmo à distância", () => {
    vi.clearAllMocks()
    const { click, send } = setup(false, 400, true, true)
    click(35)
    expect(send).not.toHaveBeenCalled()
    expect(toast.info).toHaveBeenCalledOnce()
})
it("oferece descarte confirmado da troca de mapa mesmo sem conflito ao vivo", async () => {
    const { send } = setup(true, 35, true, false, true)
    const confirm = vi.fn()
    vi.stubGlobal("confirm", confirm)
    try {
        const button = screen.getByText("Descartar rascunho")
        button.focus()
        fireEvent.click(button)
        expect(screen.getByRole("alertdialog").textContent).toContain("serão perdidas")
        fireEvent.click(screen.getByText("Voltar"))
        expect(screen.queryByRole("alertdialog")).toBeNull()
        expect(send).not.toHaveBeenCalled()
        await waitFor(() => expect(document.activeElement).toBe(button))
        fireEvent.click(button)
        fireEvent.click(screen.getByText("Confirmar descarte"))
        expect(send).toHaveBeenCalledWith({ action: "discard", stamp: "s" })
        expect(confirm).not.toHaveBeenCalled()
    } finally {
        vi.unstubAllGlobals()
    }
})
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
