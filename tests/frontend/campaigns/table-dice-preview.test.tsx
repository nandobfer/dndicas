/** @vitest-environment happy-dom */
import { it, expect, afterEach, vi } from "vitest"
import { screen, cleanup, fireEvent, waitFor } from "@testing-library/react"
import { click, mount, update, view, openManual } from "./dice-fixture"
afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
})
it("preserva as identidades ao remover o dado do meio e oferece a mesma ação sem WebGL", async () => {
    const send = mount()
    expect(screen.queryByText("Jogar")).toBeNull()
    expect(screen.getAllByLabelText(/^Adicionar d/)).toHaveLength(7)
    for (let n = 0; n < 3; n++) click("Adicionar d6")
    expect(screen.getByText("3")).toBeTruthy()
    const ids = () => Array.from(document.querySelectorAll("[data-unit]"), (node) => node.getAttribute("data-unit"))
    const [a, , c] = ids()
    fireEvent.click(screen.getAllByLabelText("Remover d6")[1])
    expect(ids()).toEqual([a, c])
    expect(screen.getByText(/Usando miniaturas/)).toBeTruthy()
    expect(document.querySelector('[style*="d6-body.png"]')).toBeTruthy()
    click("Recolher dados")
    await waitFor(() => expect(screen.queryByLabelText("Adicionar d6")).toBeNull())
    click("Expandir dados")
    expect(ids()).toEqual([a, c])
    expect(send).not.toHaveBeenCalled()
    fireEvent.click(screen.getAllByLabelText("Jogar dados · d6")[0])
    expect(send).toHaveBeenCalledOnce()
})
it("envia à prévia as faces físicas da vantagem e do percentil na cor local", () => {
    mount()
    click("Adicionar d20")
    for (const mode of ["Vantagem", "Desvantagem"]) {
        click(mode)
        expect(update).toHaveBeenLastCalledWith(
            [expect.objectContaining({ type: "d20" }), expect.objectContaining({ type: "d20" })],
            "#00ff00",
            false,
        )
    }
    click("Adicionar d100")
    click("Remover d20")
    expect(update).toHaveBeenLastCalledWith(
        [expect.objectContaining({ type: "d100" }), expect.objectContaining({ type: "d10" })],
        "#00ff00",
        false,
    )
    click("Limpar")
    expect(screen.queryByText("Jogar")).toBeNull()
})
it("começa recolhida no botão de dados, sem tomar o foco, e expande pelo clique", () => {
    mount(false)
    expect(screen.queryByRole("button", { name: "Recolher dados" })).toBeNull()
    expect(screen.queryByLabelText("Adicionar d6")).toBeNull()
    expect(document.body).toHaveFocus()
    click("Expandir dados")
    expect(screen.getByLabelText("Adicionar d6")).toBeTruthy()
})
it("ao desmontar recolhida, devolve o botão global de dados à janela de rolagem", () => {
    mount()
    expect(screen.queryByRole("button", { name: "Expandir dados" })).toBeNull()
    click("Recolher dados")
    expect(screen.getByRole("button", { name: "Expandir dados" })).toBeTruthy()
    view.hide()
    expect(screen.queryByRole("button", { name: "Expandir dados" })).toBeNull()
    click("Abrir rolagem de dados")
    expect(openManual).toHaveBeenCalledOnce()
})
it("leva o foco do teclado ao botão de dados ao recolher e de volta à barra ao expandir", async () => {
    mount()
    const press = (name: string) => {
        const button = screen.getByRole("button", { name })
        button.focus()
        // No navegador, Enter num botão focado dispara o clique sem ponteiro (detail 0).
        fireEvent.click(button, { detail: 0 })
    }
    for (let n = 0; n < 2; n++) {
        press("Recolher dados")
        expect(screen.getByRole("button", { name: "Expandir dados" })).toHaveFocus()
        await waitFor(() => expect(screen.queryByRole("button", { name: "Recolher dados" })).toBeNull())
        expect(screen.getByRole("button", { name: "Expandir dados" })).toHaveFocus()
        press("Expandir dados")
        expect(screen.getByRole("button", { name: "Recolher dados" })).toHaveFocus()
    }
})
it.each([
    ["primeiro da linha", { left: 1150, top: 700 }],
    ["último da linha", { left: 1290, top: 700 }],
    ["no topo da coluna do celular", { left: 1290, top: 560 }],
])("cresce do botão de dados e volta a ele: %s", (_, spot) => {
    // Barra em (800, 600); o botão tem 50 px. A origem esperada é o centro do botão, medido a partir da barra.
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        const fab = /dados$/.test(this.getAttribute("aria-label") ?? "")
        return (fab ? new DOMRect(spot.left, spot.top, 50, 50) : new DOMRect(800, 600, 500, 80)) as DOMRect
    })
    const origin = () => (document.querySelector('[style*="transform-origin"]') as HTMLElement).style.transformOrigin
    const expected = `${spot.left + 25 - 800}px ${spot.top + 25 - 600}px`
    mount()
    click("Recolher dados")
    expect(origin()).toBe(expected)
    click("Expandir dados")
    expect(origin()).toBe(expected)
})
