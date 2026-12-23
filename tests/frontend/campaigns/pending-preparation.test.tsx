/** @vitest-environment happy-dom */
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, renderHook, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { CAMPAIGN_EVENTS } from "@/features/campaigns/constants"
import { bindTable } from "@/features/campaigns/table/reconciliation"
import { usePendingPreparation } from "@/features/campaigns/hooks/useCampaignBarriers"
import type { Campaign } from "@/features/campaigns/types"

const m = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock("@/lib/api", () => ({ api: { get: m.get, post: vi.fn() }, apiErrorMessage: () => "" }))
vi.mock("@/features/campaigns/table/realtime/session", () => ({ useRoom: () => null }))
afterEach(() => {
    cleanup()
    m.get.mockReset()
})

// DND-117: com a mesa conectada, o aviso da prepara\u00e7\u00e3o privada segue o evento privado de cenas do mestre.
it("aparece e some com a mesa j\u00e1 conectada, pelo evento privado de cenas, sem novo quadro da sala", async () => {
    const client = new QueryClient()
    const handlers = new Map<string, (data: { campaignId: string }) => void>()
    const channel = { bind: (event: string, fn: never) => handlers.set(event, fn), unbind: vi.fn() }
    bindTable(channel as never, client, "gm")
    const campaign = { id: "c1", me: { userId: "gm" } } as Campaign
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    m.get.mockResolvedValueOnce({ data: { data: { stamp: "a", doors: [] } } })
    const { result } = renderHook(() => usePendingPreparation(campaign, "s1", true), { wrapper })
    await waitFor(() => expect(result.current).toEqual({ pending: false, stamp: "a" }))
    expect(m.get).toHaveBeenCalledWith("/campaigns/c1/table/barriers", { headers: { "X-Scene": "s1" } })
    m.get.mockResolvedValueOnce({ data: { data: { stamp: "a", doors: [], pending: true } } })
    handlers.get(CAMPAIGN_EVENTS.scenes)!({ campaignId: "c1" })
    await waitFor(() => expect(result.current?.pending).toBe(true))
    m.get.mockResolvedValueOnce({ data: { data: { stamp: "a", doors: [] } } })
    handlers.get(CAMPAIGN_EVENTS.scenes)!({ campaignId: "c1" })
    await waitFor(() => expect(result.current?.pending).toBe(false))
    expect(m.get).toHaveBeenCalledTimes(3)
})
it("fica desligado fora do editor de paredes do mestre", () => {
    const client = new QueryClient()
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const { result } = renderHook(() => usePendingPreparation({ id: "c1", me: { userId: "p" } } as Campaign, "s1", false), { wrapper })
    expect(result.current).toBeUndefined()
    expect(m.get).not.toHaveBeenCalled()
})
