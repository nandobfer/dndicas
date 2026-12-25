/** @vitest-environment happy-dom */
import { useRef } from "react"
import type { Editor } from "@tiptap/react"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { TableBubbleMenu } from "@/features/rules/components/table-bubble-menu"
import { announceAnchorMove } from "@/features/rules/utils/anchor-move"

const MENU = { width: 240, height: 38 }
/** Área de rolagem da janela, e a célula em foco, em px da tela. */
const view = { left: 100, top: 200, right: 700, bottom: 600 }
let cell: { left: number; right: number; top: number; bottom: number }

const listeners = new Map<string, Set<() => void>>()
const addRow = vi.fn()
const editor = {
    isFocused: true,
    isActive: (name: string) => name === "tableCell",
    state: { selection: { from: 1 } },
    view: { coordsAtPos: () => cell },
    on: (name: string, listener: () => void) => void listeners.set(name, (listeners.get(name) ?? new Set()).add(listener)),
    off: (name: string, listener: () => void) => void listeners.get(name)?.delete(listener),
    chain: () => ({ focus: () => ({ addRowAfter: () => ({ run: addRow }) }) }),
} as unknown as Editor
const emit = (name: string) => act(() => listeners.get(name)?.forEach((listener) => listener()))

function Window() {
    const container = useRef<HTMLDivElement>(null)
    return (
        <div data-testid="rolagem" style={{ overflowY: "auto" }}>
            <div style={{ transform: "scale(0.5)" }}>
                <div ref={container}>
                    <TableBubbleMenu editor={editor} containerRef={container} />
                </div>
            </div>
        </div>
    )
}
const at = (left: number, top: number) => {
    cell = { left, right: left, top, bottom: top + 10 }
}
const menu = () => document.querySelector<HTMLElement>('[aria-label="Ações da tabela"]')!
const place = () => ({ left: Number.parseFloat(menu().style.left), top: Number.parseFloat(menu().style.top), visibility: menu().style.visibility })
const open = () => {
    render(<Window />)
    emit("selectionUpdate")
}

beforeEach(() => {
    listeners.clear()
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(MENU.width)
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(MENU.height)
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(view.left, view.top, view.right - view.left, view.bottom - view.top))
})
afterEach(() => vi.restoreAllMocks())

it("fica acima da célula, fora do recorte e da escala da janela", () => {
    at(400, 400)
    open()
    expect(place()).toEqual({ left: 280, top: 354, visibility: "visible" })
    expect(screen.getByTestId("rolagem")).not.toContainElement(menu())
    fireEvent.click(screen.getByRole("button", { name: "Adicionar linha abaixo" }))
    expect(addRow).toHaveBeenCalledOnce()
})
it("com a célula no topo da área visível, abre abaixo dela", () => {
    at(400, 210)
    open()
    expect(place()).toMatchObject({ top: 228, visibility: "visible" })
})
it("nas laterais, não passa das bordas", () => {
    at(110, 400)
    open()
    expect(place().left).toBe(view.left)
    at(690, 400)
    emit("selectionUpdate")
    expect(place().left).toBe(view.right - MENU.width)
})
it("em área mais estreita que uma linha de botões, quebra em linhas e mantém todas as ações dentro dela", () => {
    // Celular de 320 px: sete alvos de 44 px não cabem lado a lado.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(8, 200, 304, 400))
    const row = 330
    const limit = (element: HTMLElement) => Number.parseFloat(element.style.maxWidth) || Infinity
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
        return Math.min(row, limit(this))
    })
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
        return limit(this) < row ? 100 : 54
    })
    at(290, 400)
    open()
    expect(menu().firstElementChild).toHaveClass("flex-wrap")
    expect(screen.getAllByRole("button")).toHaveLength(7)
    // Encostado nas duas bordas e acima da célula, já com a altura das duas linhas.
    expect(menu().style.maxWidth).toBe("304px")
    expect(place()).toEqual({ left: 8, top: 292, visibility: "visible" })
})
it("acompanha a rolagem e a escala, e some com a célula fora da área", () => {
    at(400, 400)
    open()
    at(400, 300)
    fireEvent.scroll(screen.getByTestId("rolagem"))
    expect(place().top).toBe(254)
    at(500, 500)
    act(announceAnchorMove)
    expect(place()).toMatchObject({ left: 380, top: 454 })
    at(400, 100)
    fireEvent.scroll(screen.getByTestId("rolagem"))
    expect(place().visibility).toBe("hidden")
})
it("clicar no menu não tira o foco do editor, e ele fecha quando o editor perde o foco", () => {
    at(400, 400)
    open()
    expect(fireEvent.mouseDown(menu())).toBe(false)
    emit("blur")
    expect(menu()).toBeNull()
})
