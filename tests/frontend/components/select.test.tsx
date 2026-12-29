/** @vitest-environment happy-dom */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { createPortal } from "react-dom"
import { describe, expect, it, vi } from "vitest"
import { Select as CoreSelect } from "@/core/ui/select"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/opex/select"

const SKILLS = ["Acrobacia", "Intimidação", "Percepção"]

function Field({ value = "Percepção", onChange = vi.fn(), disabled = false }: { value?: string; onChange?: (value: string) => void; disabled?: boolean }) {
    return (
        <Select value={value} onValueChange={onChange} disabled={disabled}>
            <SelectTrigger aria-label="Perícia">
                <SelectValue placeholder="Escolha" />
            </SelectTrigger>
            <SelectContent>
                <SelectItem value="none">Nenhuma</SelectItem>
                {SKILLS.map((skill) => (
                    <SelectItem key={skill} value={skill}>
                        {skill}
                    </SelectItem>
                ))}
                <>
                    <SelectItem value="blocked" disabled>
                        Bloqueada
                    </SelectItem>
                </>
            </SelectContent>
        </Select>
    )
}

const trigger = () => screen.getByRole("combobox", { name: "Perícia", hidden: true })
const optionNames = () => screen.getAllByRole("option").map((option) => option.textContent)

describe("Select com busca", () => {
    it("o Select do core é o mesmo componente", () => {
        expect(CoreSelect).toBe(Select)
    })

    it("mostra a opção atual, marca-a na lista e devolve a escolhida", async () => {
        const onChange = vi.fn()
        render(<Field onChange={onChange} />)
        expect(trigger()).toHaveTextContent("Percepção")
        fireEvent.click(trigger())
        expect(optionNames()).toEqual(["Nenhuma", ...SKILLS, "Bloqueada"])
        expect(screen.getByRole("option", { selected: true })).toHaveTextContent("Percepção")
        fireEvent.click(screen.getByRole("option", { name: "Acrobacia" }))
        expect(onChange).toHaveBeenCalledExactlyOnceWith("Acrobacia")
        await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull())
    })

    it("muda o destaque sem recalcular a posição das linhas no portal de uma janela deslocada", () => {
        render(createPortal(<div style={{ transform: "translate(72px, 96px)" }}><Field /></div>, document.body))
        fireEvent.click(trigger())
        const search = screen.getByRole("textbox", { name: "Buscar opção" })
        const options = screen.getAllByRole("option")
        // O happy-dom não calcula os pixels intermediários da animação. Detectamos a medição que inicia o salto.
        const measurements = options.map((option) => vi.spyOn(option.closest("li")!, "getBoundingClientRect"))
        for (const option of options.slice(0, 3)) {
            fireEvent.mouseOver(option)
            expect(search).toHaveAttribute("aria-activedescendant", option.id)
        }
        for (const measure of measurements) expect(measure).not.toHaveBeenCalled()
        expect(screen.getByRole("option", { selected: true })).toHaveTextContent("Percepção")
    })

    it("abre pelo teclado e filtra sem exigir acento; Enter escolhe a primeira", async () => {
        const onChange = vi.fn()
        render(<Field value="none" onChange={onChange} />)
        fireEvent.keyDown(trigger(), { key: "ArrowDown" })
        const search = await screen.findByRole("textbox", { name: "Buscar opção" })
        fireEvent.change(search, { target: { value: "intimidacao" } })
        await waitFor(() => expect(optionNames()).toEqual(["Intimidação"]))
        fireEvent.keyDown(search, { key: "Enter" })
        expect(onChange).toHaveBeenCalledExactlyOnceWith("Intimidação")
    })

    it("valor sem opção correspondente mostra o placeholder; opção e campo desabilitados não respondem", () => {
        const onChange = vi.fn()
        const view = render(<Field value="" onChange={onChange} />)
        expect(trigger()).toHaveTextContent("Escolha")
        fireEvent.click(trigger())
        fireEvent.click(screen.getByRole("option", { name: "Bloqueada" }))
        expect(onChange).not.toHaveBeenCalled()
        view.unmount()
        render(<Field disabled />)
        fireEvent.click(trigger())
        expect(screen.queryByRole("listbox")).toBeNull()
    })

    it("fecha ao clicar fora e no próprio campo, mesmo numa janela em portal que interrompe o pointerdown", async () => {
        render(
            createPortal(
                <div data-testid="window" onPointerDown={(event) => event.stopPropagation()}>
                    <p>Fora da lista</p>
                    <Field />
                </div>,
                document.body,
            ),
        )
        fireEvent.click(trigger())
        const outside = within(screen.getByTestId("window")).getByText("Fora da lista")
        fireEvent.pointerDown(outside)
        await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull())

        fireEvent.click(trigger())
        expect(screen.getByRole("listbox")).toBeInTheDocument()
        fireEvent.pointerDown(trigger())
        fireEvent.click(trigger())
        await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull())
    })
})
