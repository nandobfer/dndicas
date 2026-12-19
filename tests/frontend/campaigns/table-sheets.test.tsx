/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { CombatantStateEditor } from "@/features/campaigns/components/combat/CombatantStateEditor"
it("envia dano relativo e concentração sem alterar a ficha local", () => {
    const apply = vi.fn()
    render(
        <CombatantStateEditor
            row={{
                id: "a",
                name: "Ana",
                kind: "character",
                public: true,
                edit: true,
                tokens: [],
                active: false,
                conditions: [],
                focus: false,
                hp: { max: 25, current: 15, temp: 3 },
            }}
            apply={apply}
        />,
    )
    fireEvent.change(screen.getByLabelText("Quantidade de PV"), { target: { value: "7" } })
    fireEvent.click(screen.getByText("Dano"))
    expect(apply).toHaveBeenCalledWith({ action: "damage", amount: 7 })
    fireEvent.click(screen.getByText("Iniciar concentração"))
    expect(apply).toHaveBeenCalledWith({ action: "focus", spell: "" })
})
