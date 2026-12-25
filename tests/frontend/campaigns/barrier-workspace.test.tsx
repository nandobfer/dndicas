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
type Extra = { draft?: boolean; stamp?: string; view?: Record<string, unknown> }
function setup(owner: boolean, x = 35, canMove = true, locked = false, pendingMap = false, extra: Extra = {}) {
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
        stamp: extra.stamp ?? "s",
        ...extra.view,
        enabled: true,
        graph: owner ? graph : undefined,
        doors: [{ ...door, locked, a: { x: 105, y: 0 }, b: { x: 105, y: 70 } }],
    }
    const ui = (props: Extra = extra) => (
        <BarrierTools
            control={control}
            grid={initialGrid}
            active={owner}
            available
            draft={props.draft ?? pendingMap}
            disabled={false}
            exit={vi.fn()}
            send={send}
            view={view}
            history={vi.fn()}
            items={items}
            selection={[items[1]]}
        />
    )
    const { rerender, unmount } = render(ui())
    const click = (y: number) =>
        act(() => {
            for (const type of ["pointerdown", "pointerup"]) scope.dispatch(new PointerEvent(type), { x: 105, y })
        })
    return { click, send, door, rerender: () => rerender(ui()), unmount }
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
    fireEvent.change(screen.getByLabelText("Largura do vão"), { target: { value: "25" } })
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

// DND-117: o carimbo vazio de uma cena sem barreiras gravadas nunca abre o descarte, e a mesa publicada não o oferece.
it.each([false, true])("com carimbo vazio não abre o descarte ao entrar no editor (prepara\u00e7\u00e3o=%s)", (draft) => {
    const { send, rerender } = setup(true, 35, true, false, false, { draft, stamp: "" })
    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(screen.queryByText("Descartar rascunho")).toBeNull()
    rerender()
    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(document.body.style.pointerEvents).not.toBe("none")
    expect(send).not.toHaveBeenCalled()
})
it("a mesa publicada n\u00e3o oferece descarte e avisa s\u00f3 o mestre da prepara\u00e7\u00e3o pendente", () => {
    setup(true, 35, true, false, true, { draft: false, view: { conflict: true, pending: true } })
    expect(screen.queryByText("Descartar rascunho")).toBeNull()
    expect(screen.getByRole("status").textContent).toContain("Altera\u00e7\u00f5es fora da mesa")
    cleanup()
    setup(true, 35, true, false, false, { draft: false })
    expect(screen.queryByText(/guarda altera\u00e7\u00f5es/)).toBeNull()
})
it("descarte confirmado envia uma \u00fanica vez, reabre e n\u00e3o deixa camada bloqueando a p\u00e1gina", async () => {
    const { send, unmount } = setup(true, 35, true, false, true)
    const button = screen.getByText("Descartar rascunho")
    fireEvent.click(button)
    fireEvent.click(screen.getByText("Confirmar descarte"))
    expect(send).toHaveBeenCalledOnce()
    expect(screen.queryByRole("alertdialog")).toBeNull()
    fireEvent.click(button)
    expect(screen.getByRole("alertdialog")).toBeTruthy()
    unmount()
    await waitFor(() => expect(document.body.style.pointerEvents).not.toBe("none"))
    expect(send).toHaveBeenCalledOnce()
})
it("oferece as paredes do battlemap s\u00f3 na prepara\u00e7\u00e3o", () => {
    const { send } = setup(true, 35, true, false, false, { draft: true, view: { battlemap: true } })
    fireEvent.click(screen.getByText("Usar paredes do battlemap"))
    expect(send).toHaveBeenCalledWith({ action: "battlemap", stamp: "s" })
    cleanup()
    setup(true, 35, true, false, false, { draft: false, view: { battlemap: true } })
    expect(screen.queryByText("Usar paredes do battlemap")).toBeNull()
})
it("a confirma\u00e7\u00e3o de descarte mostra mapa restaurado, perdas, hist\u00f3rico e o que continua publicado", () => {
    const discard = {
        walls: 3,
        doors: 1,
        published: { walls: 2, doors: 0 },
        history: 4,
        map: { from: "Caverna \u00b7 v2", to: "Pra\u00e7a \u00b7 v1" },
        settings: [
            { label: "Luz ambiente", from: "escurid\u00e3o", to: "luz plena" },
            { label: "Jogadores abrem e fecham portas", from: "sim", to: "n\u00e3o" },
        ],
    }
    setup(true, 35, true, false, true, { view: { discard } })
    fireEvent.click(screen.getByText("Descartar rascunho"))
    const text = screen.getByTestId("discard-summary").textContent
    expect(text).toContain("O mapa da cena volta de Caverna \u00b7 v2 para Pra\u00e7a \u00b7 v1, com a grade anterior.")
    expect(text).toContain("3 paredes e 1 porta")
    expect(text).toContain("hist\u00f3rico privado de desfazer/refazer (4 entradas)")
    expect(text).toContain("Continua na mesa: 2 paredes e 0 portas.")
    expect(text).toContain("Luz ambiente volta de escurid\u00e3o para luz plena.")
    expect(text).toContain("Jogadores abrem e fecham portas volta de sim para n\u00e3o.")
    cleanup()
    setup(true, 35, true, false, false, { draft: true, view: { conflict: true, discard: { ...discard, map: undefined, settings: undefined, history: 0 } } })
    fireEvent.click(screen.getByText("Descartar rascunho"))
    const plain = screen.getByTestId("discard-summary").textContent
    expect(plain).not.toContain("O mapa da cena volta")
    expect(plain).not.toContain("Luz ambiente")
    expect(plain).toContain("N\u00e3o h\u00e1 hist\u00f3rico privado")
})

// DND-162: tipo da parede no editor.
const sent = (send: ReturnType<typeof vi.fn>) => send.mock.calls.at(-1)![0].graph.walls as { seeThrough?: true }[]
it("troca o tipo da parede selecionada para invisível", () => {
    const { click, send } = setup(true)
    click(-50)
    fireEvent.click(screen.getByRole("button", { name: "Invisível" }))
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ action: "replace", stamp: "s" }))
    expect(sent(send)).toEqual([expect.objectContaining({ seeThrough: true })])
    // Um trecho só: não há o que levar ao contorno.
    expect(screen.queryByText("Aplicar ao contorno inteiro")).toBeNull()
})
