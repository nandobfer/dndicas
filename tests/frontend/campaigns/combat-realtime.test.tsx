/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { act, renderHook } from "@testing-library/react"
import { QueryClient } from "@tanstack/react-query"
import { useCampaignCombat } from "@/features/campaigns/hooks/useCampaignCombat"
import { TableContext, TableSession } from "@/features/campaigns/table/realtime/session"
import type { Campaign } from "@/features/campaigns/types"
import { api } from "@/lib/api"
vi.mock("@/lib/api", () => ({ api: { get: vi.fn() } }))
it("suspende as ações e não inicia uma operação ao observar um jogador", async () => {
    const room = new TableSession({ me: { userId: "a" }, id: "ca" } as Campaign, "s", 1, new QueryClient(), vi.fn())
    room.ready = true
    room.observing = "jogador"
    room.send = vi.fn()
    const { result, unmount } = renderHook(useCampaignCombat, {
        wrapper: ({ children }) => <TableContext.Provider value={room}>{children}</TableContext.Provider>,
    })
    expect(result.current.suspended).toBe(true)
    await result.current.send({ action: "next" }, 1)
    expect(result.current.busy).toBe(false)
    expect(room.send).toHaveBeenCalledExactlyOnceWith({ type: "combat-watch" })
    unmount()
})
it("suspende indicadores e retira o pet revogado por HTTP sem nova admissão", async () => {
    const room = new TableSession({ me: { userId: "a" }, id: "ca" } as Campaign, "s", 1, new QueryClient(), vi.fn())
    room.ready = true
    room.send = vi.fn()
    const pet = { key: "npc:pet", name: "Lobo", tokens: ["t"], edit: true }
    const response = (actors: (typeof pet)[]) => ({ data: { data: { sequence: 1, actors } } })
    const http = Promise.withResolvers<ReturnType<typeof response>>()
    vi.mocked(api.get)
        .mockResolvedValueOnce(response([pet]))
        .mockReturnValueOnce(http.promise)
    const { result, rerender, unmount } = renderHook(useCampaignCombat, {
        wrapper: ({ children }) => <TableContext.Provider value={room}>{children}</TableContext.Provider>,
    })
    await act(async () => {})
    expect(room.indicators.get("t")).toEqual(pet)
    room.ready = false
    rerender()
    expect(result.current.suspended).toBe(true)
    expect(room.indicators.size).toBe(0)
    await act(async () => http.resolve(response([])))
    expect(result.current.snapshot?.actors).toEqual([])
    expect(result.current.suspended).toBe(false)
    expect(room.indicators.size).toBe(0)
    unmount()
})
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
