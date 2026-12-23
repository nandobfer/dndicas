/** @vitest-environment happy-dom */
import { useState } from "react"
import { fireEvent, render, screen } from "@testing-library/react"
import { expect, it } from "vitest"
import { CheckboxField } from "@/features/campaigns/components/CheckboxField"

function Field() {
    const [checked, setChecked] = useState(false)
    return (
        <CheckboxField checked={checked} onChange={setChecked}>
            Usar na análise
        </CheckboxField>
    )
}

it("o clique na caixinha e no texto marca e desmarca uma vez só", () => {
    render(<Field />)
    const input = screen.getByRole<HTMLInputElement>("checkbox", { name: "Usar na análise" })
    for (const target of [input.nextElementSibling!, screen.getByText("Usar na análise")]) {
        fireEvent.click(target)
        expect(input.checked).toBe(true)
        fireEvent.click(target)
        expect(input.checked).toBe(false)
    }
})
