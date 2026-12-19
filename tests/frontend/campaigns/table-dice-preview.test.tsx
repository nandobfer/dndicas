/** @vitest-environment happy-dom */
import { it, expect, afterEach } from "vitest"
import { screen, cleanup, fireEvent } from "@testing-library/react"
import { click, mount, update } from "./dice-fixture"
afterEach(cleanup)
it("preserva as identidades ao remover o dado do meio e oferece a mesma ação sem WebGL", () => {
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
    click("Dados")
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
