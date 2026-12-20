/** @vitest-environment happy-dom */
import { useState } from "react"
import { fireEvent, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { renderWithQueryClient } from "../test-utils"
import CampaignTable from "@/features/campaigns/components/table/CampaignTable"
import type { Campaign } from "@/features/campaigns/types"

vi.mock("@/features/campaigns/hooks/useCampaignTable", () => ({
    useCampaignResource: () => ({ data: { activeScene: { id: "s", name: "Torre" } } }),
}))
vi.mock("@/features/campaigns/components/tokens/TokenWorkspace", () => ({ TokenWorkspace: () => null }))
vi.mock("@/features/campaigns/components/preparation/CampaignPreparation", () => ({ CampaignPreparation: () => null }))
vi.mock("@/features/campaigns/table/realtime/session", async (original) => ({
    ...(await original<typeof import("@/features/campaigns/table/realtime/session")>()),
    useTableSession() {
        const [hidden, hide] = useState(false)
        const [publish, toggle] = useState(false)
        return { room: { ready: true }, hidden, hide, publish, toggle }
    },
}))

it.each(["owner", "player"])("mostra os ícones de ações disponíveis para %s", (role) => {
    const campaign = { id: "c", me: { role }, members: [] } as unknown as Campaign
    renderWithQueryClient(<CampaignTable campaign={campaign} paused={false} presence={null} />)
    expect(document.querySelector('[data-campaign-table]')?.className).toContain('var(--safe-height)')
    const button = (name: string) => screen.getByRole("button", { name })
    expect(button("Ocultar cursores").querySelector("svg")).toBeTruthy()
    fireEvent.click(button("Ocultar cursores"))
    expect(button("Mostrar cursores").querySelector("svg")).toBeTruthy()
    if (role === "owner") {
        expect(button("Cenas").querySelector("svg")).toBeTruthy()
        fireEvent.click(button("Compartilhar meu cursor"))
        expect(button("Ocultar meu cursor").querySelector("svg")).toBeTruthy()
    } else {
        expect(screen.queryByText("Cenas")).toBeNull()
        expect(screen.queryByText("Compartilhar meu cursor")).toBeNull()
    }
})
