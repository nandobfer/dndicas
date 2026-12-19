/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { SheetRoll, SheetRollContext } from "@/features/campaign-shared/components/sheet-roll"
it("somente a ficha autorizada na mesa oferece o dado", () => {
    const launch = vi.fn(),
        button = <SheetRoll label="Percepção" roll="skill" choice="Percepção" />
    const { rerender } = render(button)
    expect(screen.queryByRole("button")).toBeNull()
    rerender(<SheetRollContext.Provider value={launch}>{button}</SheetRollContext.Provider>)
    fireEvent.click(screen.getByLabelText("Rolar Percepção"))
    expect(launch).toHaveBeenCalledWith({ roll: "skill", choice: "Percepção" })
})
