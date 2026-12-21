/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { render, fireEvent, screen } from "@testing-library/react"
import { TokenLightSettings } from "@/features/campaigns/components/vision/TokenLightSettings"
import { newToken } from "@/features/campaigns/tokens/schema"
it("mantém ajustes locais até aplicar e não concede visão ao criar uma luz", () => {
    const save = vi.fn(),
        item = {
            ...newToken({ kind: "pseudo", name: "Brasa" }, "1", 1, { x: 1, y: 1 }, 0),
            canFrame: false,
            canMove: true,
            color: "#ffffff",
        }
    render(<TokenLightSettings item={item} save={save} unit="ft" />)
    fireEvent.click(screen.getByText("Luz"))
    fireEvent.click(screen.getByText("Lanterna direcionada"))
    expect(save).not.toHaveBeenCalled()
    expect(screen.queryByText("Visão habilitada")).toBeNull()
    fireEvent.click(screen.getByText("Aplicar luz"))
    expect(save).toHaveBeenCalledWith({ light: expect.objectContaining({ angle: 60, bright: 60, enabled: true }) })
})
