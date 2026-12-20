/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import { ExplorationSettings } from "@/features/campaigns/components/vision/ExplorationSettings"
import { daylight } from "@/features/campaigns/vision/schema"
it.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
])("mantém as opções independentes: manual %s, automática %s", (manualFog, persistent) => {
    const value = { ...daylight, manualFog, persistent },
        set = vi.fn()
    render(<ExplorationSettings value={value} set={set} />)
    fireEvent.click(screen.getByText("Névoa manual"))
    expect(set).toHaveBeenCalledWith({ ...value, manualFog: !manualFog })
    fireEvent.click(screen.getByText("Exploração persistente"))
    expect(set).toHaveBeenCalledWith({ ...value, persistent: !persistent })
})
