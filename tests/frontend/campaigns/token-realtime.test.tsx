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
const post = vi.hoisted(() => vi.fn())
vi.mock("@/lib/api", () => ({ api: { get, post } }))
it("cancela a sessão mesmo com a abertura em trânsito e usa outra no próximo arrasto", async () => {
    const c = { id: "c", me: { id: "b", userId: "b" } } as Campaign
    const refresh = vi.fn()
    const { result } = renderHook(() => useTokenRealtime(c, "s", 1, false, refresh))
    const cmd = { action: "move" as const, targets: [{ id: "t", revision: 1 }], position: { x: 1, y: 2 }, free: false }
    const clock = vi.spyOn(performance, "now").mockReturnValue(5000)
    try {
        post.mockResolvedValueOnce({ data: { data: { ticket: "first" } } })
            .mockResolvedValueOnce({ data: { data: { drag: "a" } } })
            .mockResolvedValueOnce({})
        await act(async () => {
            result.current.send(cmd)
            await Promise.resolve()
            result.current.send(cmd, true)
        })
        expect(post.mock.calls.map(([, , config]) => config.headers["X-Gesture"])).toEqual(["reserve", "start", "a"])
        expect(post.mock.calls[2][2].headers["X-Cancel"]).toBe("1")
        clock.mockReturnValue(5100)
        post.mockResolvedValueOnce({ data: { data: { ticket: "second" } } })
            .mockResolvedValueOnce({ data: { data: { drag: "b" } } })
            .mockResolvedValueOnce({ data: { data: { synced: true } } })
        await act(async () => result.current.send(cmd))
        expect(post.mock.calls[4][2].headers["X-Reservation"]).toBe("second")
        expect(post.mock.calls[5][2].headers).toMatchObject({ "X-Gesture": "b", "X-Cancel": "0" })
    } finally {
        clock.mockRestore()
    }
})
it.each([false, true])("retoma apenas o arrasto ativo após expiração no servidor (cancelado: %s)", async (cancelled) => {
    post.mockReset()
    const c = { id: "c", me: { id: "b", userId: "b" } } as Campaign
    const refresh = vi.fn()
    const { result } = renderHook(() => useTokenRealtime(c, "s", 1, false, refresh))
    const cmd = { action: "move" as const, targets: [{ id: "t", revision: 1 }], position: { x: 1, y: 2 }, free: false }
    const clock = vi.spyOn(performance, "now").mockReturnValue(5000)
    let resume!: (value: unknown) => void
    const suspended = new Promise((resolve) => {
        resume = resolve
    })
    const ok = { data: { data: { synced: true } } }
    try {
        post.mockResolvedValueOnce({ data: { data: { ticket: "first" } } })
            .mockResolvedValueOnce({ data: { data: { drag: "a" } } })
            .mockResolvedValueOnce(ok)
            .mockReturnValue(suspended)
        await act(async () => result.current.send(cmd))
        for (const x of [5700, 6400, 7100]) {
            clock.mockReturnValue(x)
            await act(async () => result.current.send({ ...cmd, position: { x, y: 2 } }))
        }
        if (cancelled) await act(async () => result.current.send(cmd, true))
        post.mockResolvedValueOnce({ data: { data: { ticket: "second" } } })
            .mockResolvedValueOnce({ data: { data: { drag: "b" } } })
            .mockResolvedValueOnce(ok)
        await act(async () => resume({ data: { data: { synced: false, rejected: "expired" } } }))
        const sessions = post.mock.calls.map(([, , config]) => config.headers["X-Gesture"])
        expect(sessions.filter((id) => id === "start")).toHaveLength(cancelled ? 1 : 2)
        if (!cancelled) {
            expect(sessions.at(-1)).toBe("b")
            expect(post.mock.calls.at(-1)![1].position.x).toBe(7100)
        }
    } finally {
        clock.mockRestore()
        post.mockReset()
    }
})
it("ignora publicação e sequência antigas e encerra a prévia no cancelamento e no desmonte", async () => {
    vi.useFakeTimers()
    try {
        const refresh = vi.fn(),
            c = { id: "c", me: { id: "b", userId: "b" } } as Campaign
        const { result, unmount } = renderHook(() => useTokenRealtime(c, "s", 1, false, refresh))
        const e = {
            campaignId: "c",
            sceneId: "s",
            version: 1,
            memberId: "a",
            kind: "move",
            sequence: 2,
            at: Date.now() + 600000,
            deliveredAt: Date.now() + 600000,
            items: [],
        }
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
