/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { act, renderHook } from "@testing-library/react"
import { useTokenRealtime } from "@/features/campaigns/hooks/useTokenRealtime"
import type { Campaign } from "@/features/campaigns/types"
import { CAMPAIGN_EVENTS as events } from "@/features/campaigns/constants"
const listeners = new Map<string, (e: unknown) => void>()
vi.mock("@/lib/pusher/client", () => ({
    acquireChannel: () => ({ bind: listeners.set.bind(listeners), unbind: listeners.delete.bind(listeners) }),
    releaseChannel: vi.fn(),
    isPusherClientAvailable: () => true,
}))
const get = vi.hoisted(() => vi.fn())
vi.mock("@/lib/api", () => ({ api: { get } }))
it("ignora publicação e sequência antigas e encerra a prévia no cancelamento e no desmonte", async () => {
    vi.useFakeTimers()
    try {
        const refresh = vi.fn(),
            c = { id: "c", me: { id: "b", userId: "b" } } as Campaign
        const { result, unmount } = renderHook(() => useTokenRealtime(c, "s", 1, false, refresh))
        const e = { campaignId: "c", sceneId: "s", version: 1, memberId: "a", kind: "move", sequence: 2, at: Date.now(), items: [] }
        await act(async () => listeners.get(events.preview)!({ ...e, version: 0 }))
        expect(result.current.frames).toHaveLength(0)
        get.mockResolvedValueOnce({ data: { data: e } })
        await act(async () => listeners.get(events.preview)!(e))
        expect(get).toHaveBeenCalledWith("/campaigns/c/table/tokens/gestures/a", expect.anything())
        expect(result.current.frames).toHaveLength(1)
        act(() => listeners.get(events.cancelled)!({ ...e, sequence: 4 }))
        act(() => vi.advanceTimersByTime(90))
        await act(async () => listeners.get(events.preview)!({ ...e, sequence: 3 }))
        expect(result.current.frames).toHaveLength(0)
        get.mockResolvedValueOnce({ data: { data: { ...e, sequence: 5 } } })
        await act(async () => listeners.get(events.preview)!({ ...e, sequence: 5 }))
        expect(result.current.frames).toHaveLength(1)
        unmount()
        expect(listeners.size).toBe(0)
        expect(vi.getTimerCount()).toBe(0)
    } finally {
        vi.useRealTimers()
    }
})
