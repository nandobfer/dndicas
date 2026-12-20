import { vi } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { useCampaignDice } from "@/features/campaigns/hooks/useCampaignDice"
import { TableDiceBar } from "@/features/campaigns/components/dice/TableDiceBar"
import { TableSession } from "@/features/campaigns/table/realtime/session"
import type { Campaign } from "@/features/campaigns/types"
vi.mock("@/lib/api", () => ({ api: { get: vi.fn().mockResolvedValue({ data: { data: { items: [], more: false } } }) } }))
export const update = vi.fn()
vi.mock("@/features/dice-roller/visual/preview-surface", () => ({
    mountPreview: (_: unknown, ready: (state: string) => void) => {
        ready("failed")
        return { update, dispose: vi.fn() }
    },
}))
export const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
export function mount() {
    const client = new QueryClient(),
        campaign = { id: "c", me: { id: "m", userId: "p", primaryColor: "#00ff00" } } as Campaign
    const room = new TableSession(campaign, "s", 1, client, vi.fn()),
        send = vi.fn()
    room.ready = true
    room.send = send
    function Bar() {
        return <TableDiceBar d={useCampaignDice(campaign, room)} active={false} history={false} toggleHistory={vi.fn()} />
    }
    render(
        <QueryClientProvider client={client}>
            <Bar />
        </QueryClientProvider>,
    )
    return send
}
