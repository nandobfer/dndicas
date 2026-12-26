/** @vitest-environment happy-dom */
import { vi, it, expect } from "vitest"
import { act, renderHook, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query"
import { preparationOverviewKey } from "@/features/campaigns/hooks/useCampaignWorld"
import { useCampaignRealtime } from "@/features/campaigns/hooks/useCampaignRealtime"
const m = vi.hoisted(() => ({ bind: vi.fn(), unbind: vi.fn(), router: {}, release: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => m.router }))
vi.mock("@/lib/pusher/client", () => ({ acquireChannel: () => m, releaseChannel: m.release, isPusherClientAvailable: () => true }))
it("atualiza só a biblioteca da campanha do evento e remove a inscrição", async () => {
    const client = new QueryClient(),
        queryFn = vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2)
    const other = ["campaigns", "u", "outra", "maps", "active", 1, ""]
    client.setQueryData(other, 1)
    const hook = renderHook(
        () => {
            useCampaignRealtime("u", "c")
            return useQuery({ queryKey: ["campaigns", "u", "c", "maps", "active", 1, ""], queryFn })
        },
        { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> },
    )
    await waitFor(() => expect(hook.result.current.data).toBe(1))
    const event = "campaigns.maps.changed",
        handler = m.bind.mock.calls.find(([name]) => name === event)?.[1]
    act(() => handler({ campaignId: "c" }))
    await waitFor(() => expect(hook.result.current.data).toBe(2))
    expect(client.getQueryState(other)?.isInvalidated).toBe(false)
    hook.unmount()
    expect(m.unbind).toHaveBeenCalledWith(event, handler)
    expect(m.release).toHaveBeenCalledWith("private-campaigns-u-u")
    client.clear()
})
it("a visão geral aberta acompanha a mesa, as cenas, as gravações e a análise", async () => {
    m.bind.mockClear()
    m.unbind.mockClear()
    const client = new QueryClient(),
        other = preparationOverviewKey("u", "outra")
    let reads = 0
    client.setQueryData(other, 1)
    const hook = renderHook(
        () => {
            useCampaignRealtime("u", "c")
            return useQuery({ queryKey: preparationOverviewKey("u", "c"), queryFn: async () => ++reads })
        },
        { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> },
    )
    await waitFor(() => expect(hook.result.current.data).toBe(1))
    const events = ["campaigns.table.changed", "campaigns.scenes.changed", "campaigns.recording.changed", "campaigns.recording.history.changed", "campaigns.analysis.changed"]
    for (const [i, event] of events.entries()) {
        act(() => m.bind.mock.calls.filter(([name]) => name === event).forEach(([, handler]) => handler({ campaignId: "c", version: i + 1, revision: i + 1 })))
        await waitFor(() => expect(hook.result.current.data).toBe(i + 2))
    }
    expect(client.getQueryState(other)?.isInvalidated).toBe(false)
    hook.unmount()
    const bound = (mock: typeof m.bind) => mock.mock.calls.filter(([name]) => events.includes(name)).length
    expect(bound(m.unbind)).toBe(bound(m.bind))
    client.clear()
})
it("um rascunho de battlemap que mudou atualiza o assistente, os lugares, o Preparar tudo e a one-shot só da campanha do evento", async () => {
    m.bind.mockClear()
    m.unbind.mockClear()
    const client = new QueryClient()
    const invalidate = vi.spyOn(client, "invalidateQueries")
    const hook = renderHook(() => useCampaignRealtime("u", "c"), { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> })
    const event = "campaigns.battlemaps.changed",
        handlers = m.bind.mock.calls.filter(([name]) => name === event).map(([, handler]) => handler)
    expect(handlers).toHaveLength(1)
    invalidate.mockClear()
    act(() => handlers[0]({ campaignId: "c" }))
    const keys = JSON.stringify(invalidate.mock.calls.map(([filter]) => filter?.queryKey))
    for (const part of ["battlemaps", "scene-prep", "ready", "oneshot"]) expect(keys).toContain(`"${part}"`)
    expect(keys).not.toContain('"outra"')
    hook.unmount()
    expect(m.unbind).toHaveBeenCalledWith(event, handlers[0])
    client.clear()
})
