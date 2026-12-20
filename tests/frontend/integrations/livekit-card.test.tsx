/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { LiveKitCard } from "@/features/livekit/Card"
const diagnose = vi.hoisted(() => vi.fn(async () => "Verificado"))
vi.mock("@/features/livekit/client/diagnostic", () => ({ diagnose }))
it("exige confirmação antes da captura", async () => {
    render(<LiveKitCard />)
    fireEvent.click(screen.getByText("Testar captura de áudio"))
    expect(diagnose).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByText("Iniciar captura"))
    await waitFor(() => expect(diagnose).toHaveBeenCalledWith("capture", expect.any(AbortSignal)))
})
