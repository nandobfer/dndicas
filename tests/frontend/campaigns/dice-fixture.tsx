import { vi } from "vitest"
import { act, render, screen, fireEvent } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { useState } from "react"
import { DiceRollerFab } from "@/features/dice-roller/components/dice-roller-fab"
import { useCampaignDice } from "@/features/campaigns/hooks/useCampaignDice"
import { TableDiceBar } from "@/features/campaigns/components/dice/TableDiceBar"
import { TableSession } from "@/features/campaigns/table/realtime/session"
import type { Campaign } from "@/features/campaigns/types"
vi.mock("@/lib/api", () => ({ api: { get: vi.fn().mockResolvedValue({ data: { data: { items: [], more: false } } }) } }))
export const update = vi.fn()
export const openManual = vi.fn()
vi.mock("@/features/dice-roller/components/dice-roll-context", () => ({ useDiceRoller: () => ({ openManual }) }))
/** Retira só a barra, com o botão global ainda na tela. */
export const view = { hide: () => {} }
vi.mock("@/features/dice-roller/visual/preview-surface", () => ({
    mountPreview: (_: unknown, ready: (state: string) => void) => {
        ready("failed")
        return { update, dispose: vi.fn() }
    },
}))
export const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
/** A barra começa recolhida; por padrão, o teste já a expande. */
export function mount(expand = true) {
    const client = new QueryClient(),
        campaign = { id: "c", me: { id: "m", userId: "p", primaryColor: "#00ff00" } } as Campaign
    const room = new TableSession(campaign, "s", 1, client, vi.fn()),
        send = vi.fn()
    room.ready = true
    room.send = send
    function Bar() {
        return <TableDiceBar d={useCampaignDice(campaign, room)} active={false} history={false} toggleHistory={vi.fn()} />
    }
    function Page() {
        const [shown, show] = useState(true)
        view.hide = () => act(() => show(false))
        return (
            <>
                {shown && <Bar />}
                <DiceRollerFab />
            </>
        )
    }
    render(
        <QueryClientProvider client={client}>
            <Page />
        </QueryClientProvider>,
    )
    if (expand) click("Expandir dados")
    return send
}
