/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { render, fireEvent, screen } from "@testing-library/react"
import { ResetExplorationDialog } from "@/features/campaigns/components/vision/ResetExplorationDialog"
it.each(["Cancelar", "Reiniciar exploração"])("confirmação indica a cena e o destinatário: %s", (action) => {
    const confirm = vi.fn()
    render(<ResetExplorationDialog scene="Torre" target="Rui" close={vi.fn()} confirm={confirm} />)
    expect(screen.getByText("Torre")).toBeTruthy()
    expect(screen.getByText("Rui")).toBeTruthy()
    fireEvent.click(screen.getByText(action))
    expect(confirm).toHaveBeenCalledTimes(action === "Cancelar" ? 0 : 1)
})
