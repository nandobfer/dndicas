/** @vitest-environment happy-dom */
import { useState } from "react"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { Eye, EyeOff, Sun } from "lucide-react"
import { expect, it, vi } from "vitest"
import { DraftFooter, IconOptions, SwitchRow, UnitField, WindowSection } from "@/features/campaigns/components/window"

const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } })

it("o campo com envio ao sair preserva o que está sendo digitado quando chega valor novo", () => {
    const set = vi.fn()
    const field = (value: number) => <UnitField label="Raio" unit="m" min={0} max={10} commit="blur" value={value} set={set} />
    const { rerender } = render(field(3))
    const input = screen.getByLabelText("Raio")
    type(input, "7")
    rerender(field(5))
    expect(input).toHaveProperty("value", "7")
    expect(set).not.toHaveBeenCalled()
    fireEvent.blur(input)
    expect(set).toHaveBeenCalledExactlyOnceWith(7)
    expect(input).toHaveProperty("value", "5")
})
it("recusa valor fora da faixa sem enviar e liga o erro ao campo", () => {
    const set = vi.fn()
    render(<UnitField label="Raio" unit="m" min={0} max={10} commit="blur" value={3} set={set} />)
    const input = screen.getByLabelText("Raio")
    for (const [value, message] of [
        ["11", "De 0 a 10."],
        ["", "Informe um número."],
    ]) {
        type(input, value)
        fireEvent.keyDown(input, { key: "Enter" })
        expect(input).toHaveAttribute("aria-invalid", "true")
        expect(input.getAttribute("aria-describedby")).toContain(screen.getByText(message).id)
    }
    expect(set).not.toHaveBeenCalled()
})
it("mantém o valor digitado à vista até o envio terminar", async () => {
    let done = () => {}
    render(<UnitField label="Raio" unit="m" commit="blur" value={3} set={() => new Promise<void>((ok) => (done = ok))} />)
    const input = screen.getByLabelText("Raio")
    type(input, "7")
    fireEvent.blur(input)
    expect(input).toHaveProperty("value", "7")
    await act(async () => done())
    expect(input).toHaveProperty("value", "3")
})
it("as opções com ícone andam pelas setas sem escolher", () => {
    const change = vi.fn()
    render(
        <IconOptions
            label="Ação"
            value="a"
            options={[
                { value: "a", label: "Revelar", Icon: Eye },
                { value: "b", label: "Ocultar", Icon: EyeOff },
            ]}
            onChange={change}
        />,
    )
    const [first, second] = screen.getAllByRole("button")
    expect(first).toHaveAttribute("aria-pressed", "true")
    first.focus()
    fireEvent.keyDown(first, { key: "ArrowRight" })
    expect(document.activeElement).toBe(second)
    fireEvent.keyDown(second, { key: "Home" })
    expect(document.activeElement).toBe(first)
    expect(change).not.toHaveBeenCalled()
    fireEvent.click(second)
    expect(change).toHaveBeenCalledWith("b")
})
it("o interruptor responde ao clique no rótulo e a seção só mostra os detalhes ligada", () => {
    function Panel() {
        const [on, set] = useState(false),
            [row, flip] = useState(false)
        return (
            <WindowSection title="Luz" Icon={Sun} toggle={{ label: "Emitir luz", value: on, set }} details={<p>Ajustes</p>}>
                <SwitchRow label="Bloqueado" hint="Ninguém move." value={row} set={flip} />
            </WindowSection>
        )
    }
    render(<Panel />)
    fireEvent.click(screen.getByText("Bloqueado"))
    expect(screen.getByRole("switch", { name: "Bloqueado" })).toBeChecked()
    expect(screen.getByRole("switch", { name: "Bloqueado" })).toHaveAccessibleDescription("Ninguém move.")
    expect(screen.queryByText("Ajustes")).toBeNull()
    fireEvent.click(screen.getByRole("switch", { name: "Emitir luz" }))
    expect(screen.getByRole("region", { name: "Luz" }).textContent).toContain("Ajustes")
})
it("o rodapé de rascunho só libera Aplicar com mudança válida e fora de envio", () => {
    const footer = (props: Partial<Parameters<typeof DraftFooter>[0]>) => (
        <DraftFooter dirty={false} discard={vi.fn()} apply={vi.fn()} {...props} />
    )
    const { rerender } = render(footer({}))
    const apply = () => screen.getByRole("button", { name: "Aplicar" })
    expect(apply()).toBeDisabled()
    rerender(footer({ dirty: true }))
    expect(apply()).toBeEnabled()
    expect(screen.getByRole("status").textContent).toBe("Alterações não aplicadas.")
    for (const blocked of [{ invalid: true }, { busy: true }]) {
        rerender(footer({ dirty: true, ...blocked }))
        expect(apply()).toBeDisabled()
    }
    rerender(footer({ dirty: true, error: "Falhou." }))
    expect(screen.getByRole("status").textContent).toBe("Falhou.")
    expect(apply()).toBeEnabled()
})
