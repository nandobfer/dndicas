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
    // Cada opção envia só o próprio campo, para não desfazer o que outra aba aplicou.
    fireEvent.click(screen.getByText("Névoa manual"))
    expect(set.mock.lastCall).toEqual([{ manualFog: !manualFog }])
    fireEvent.click(screen.getByText("Exploração persistente"))
    expect(set.mock.lastCall).toEqual([{ persistent: !persistent }])
})
