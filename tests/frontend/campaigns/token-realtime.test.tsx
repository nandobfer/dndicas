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
it("ignora publicação e sequência antigas e encerra a prévia no cancelamento e no desmonte", () => {
    vi.useFakeTimers()
    try {
        const refresh = vi.fn(),
            c = { id: "c", me: { id: "b", userId: "b" } } as Campaign
        const { result, unmount } = renderHook(() => useTokenRealtime(c, "s", 1, false, refresh))
        const e = { campaignId: "c", sceneId: "s", version: 1, memberId: "a", kind: "move", sequence: 2, at: Date.now(), items: [] }
        act(() => listeners.get(events.preview)!({ ...e, version: 0 }))
        expect(result.current.frames).toHaveLength(0)
        act(() => listeners.get(events.preview)!(e))
        expect(result.current.frames).toHaveLength(1)
        act(() => listeners.get(events.cancelled)!({ ...e, sequence: 4 }))
        act(() => vi.advanceTimersByTime(90))
        act(() => listeners.get(events.preview)!({ ...e, sequence: 3 }))
        expect(result.current.frames).toHaveLength(0)
        act(() => listeners.get(events.preview)!({ ...e, sequence: 5 }))
        expect(result.current.frames).toHaveLength(1)
        unmount()
        expect(listeners.size).toBe(0)
        expect(vi.getTimerCount()).toBe(0)
    } finally {
        vi.useRealTimers()
    }
})
