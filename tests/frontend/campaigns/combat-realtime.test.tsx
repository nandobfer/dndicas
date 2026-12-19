/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { act, renderHook } from "@testing-library/react"
import { QueryClient } from "@tanstack/react-query"
import { useCampaignCombat } from "@/features/campaigns/hooks/useCampaignCombat"
import { TableContext, TableSession } from "@/features/campaigns/table/realtime/session"
import type { Campaign } from "@/features/campaigns/types"
import { api } from "@/lib/api"
vi.mock("@/lib/api", () => ({ api: { get: vi.fn() } }))
it("reconcilia ACK perdido por UUID e ignora HTTP atrasado", async () => {
    vi.useFakeTimers()
    try {
        const room = new TableSession({ me: { userId: "a" }, id: "ca" } as Campaign, "s", 1, new QueryClient(), vi.fn())
        room.ready = true
        room.send = vi.fn()
        const snapshot = { status: "running" as const, sequence: 3, revision: 2, round: 1, encounter: "a", actors: [] }
        vi.mocked(api.get)
            .mockResolvedValueOnce({ data: { data: { ...snapshot, sequence: 1, round: 0 } } })
            .mockResolvedValueOnce({ data: { data: { revision: 3 } } })
        const { result, unmount } = renderHook(useCampaignCombat, {
            wrapper: ({ children }) => <TableContext.Provider value={room}>{children}</TableContext.Provider>,
        })
        await act(async () => room.combat?.({ type: "combat-state", snapshot }))
        expect(result.current.snapshot?.round).toBe(1)
        act(() => {
            void result.current.send({ action: "next" })
            void result.current.send({ action: "next" })
        })
        await act(async () => vi.advanceTimersByTimeAsync(5100))
        expect(result.current.busy).toBe(false)
        expect(vi.mocked(room.send).mock.calls.filter(([m]) => (m as { type: string }).type === "combat")).toHaveLength(1)
        unmount()
    } finally {
        vi.useRealTimers()
    }
})
