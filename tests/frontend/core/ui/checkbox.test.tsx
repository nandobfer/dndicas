/** @vitest-environment happy-dom */
import { useState } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { Checkbox } from "@/core/ui/checkbox"

function Field({ labelled }: { labelled: boolean }) {
    const [checked, setChecked] = useState(false)
    const box = <Checkbox checked={checked} onCheckedChange={setChecked} aria-label="Aceito" />
    return labelled ? <label>{box} Aceito</label> : box
}
afterEach(cleanup)

describe("Checkbox", () => {
    it.each([true, false])("o clique na caixinha marca e desmarca uma vez só (dentro de label: %s)", (labelled) => {
        render(<Field labelled={labelled} />)
        const input = screen.getByRole("checkbox") as HTMLInputElement
        const box = input.nextElementSibling!
        fireEvent.click(box)
        expect(input.checked).toBe(true)
        fireEvent.click(box)
        expect(input.checked).toBe(false)
    })
})
