/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { act, renderHook } from "@testing-library/react"
import { useTokenRealtime } from "@/features/campaigns/hooks/useTokenRealtime"
import type { Campaign } from "@/features/campaigns/types"
import { CAMPAIGN_EVENTS as events } from "@/features/campaigns/constants"
const listeners = new Map<string, (e: unknown) => void | Promise<void>>()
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
        let activate!: (value: unknown) => void
        const response = new Promise((resolve) => {
            activate = resolve
        })
        post.mockResolvedValueOnce({ data: { data: { ticket: "first" } } })
            .mockReturnValueOnce(response)
            .mockResolvedValueOnce({})
        await act(async () => {
            result.current.send(cmd)
            clock.mockReturnValue(5160)
            result.current.send({ ...cmd, position: { x: 40, y: 2 } })
            await Promise.resolve()
            expect(post.mock.calls[1][1].position.x).toBe(40)
            clock.mockReturnValue(5300)
            result.current.send(cmd, true)
            clock.mockReturnValue(5320)
            activate({ data: { data: { drag: "a", accepted: true } } })
        })
        expect(post.mock.calls.map(([, , config]) => config.headers["X-Gesture"])).toEqual(["reserve", "start", "a"])
        expect(post.mock.calls[2][2].headers["X-Cancel"]).toBe("1")
        clock.mockReturnValue(5400)
        post.mockResolvedValueOnce({ data: { data: { ticket: "second" } } })
            .mockResolvedValueOnce({ data: { data: { drag: "b", accepted: true } } })
            .mockResolvedValueOnce({ data: { data: { synced: true } } })
        await act(async () => result.current.send(cmd))
        expect(post.mock.calls[4][2].headers["X-Reservation"]).toBe("second")
        expect(post).toHaveBeenCalledTimes(5)
        clock.mockReturnValue(5500)
        await act(async () => result.current.send(cmd))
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
    try {
        post.mockResolvedValueOnce({ data: { data: { ticket: "first" } } })
            .mockResolvedValueOnce({ data: { data: { drag: "a", accepted: true } } })
            .mockReturnValue(suspended)
        await act(async () => result.current.send(cmd))
        for (const x of [5700, 6400, 7100]) {
            clock.mockReturnValue(x)
            await act(async () => result.current.send({ ...cmd, position: { x, y: 2 } }))
        }
        if (cancelled) await act(async () => result.current.send(cmd, true))
        post.mockResolvedValueOnce({ data: { data: { ticket: "second" } } }).mockResolvedValueOnce({
            data: { data: { drag: "b", accepted: true } },
        })
        await act(async () => resume({ data: { data: { synced: false, rejected: "expired" } } }))
        const sessions = post.mock.calls.map(([, , config]) => config.headers["X-Gesture"])
        expect(sessions.filter((id) => id === "start")).toHaveLength(cancelled ? 1 : 2)
        if (!cancelled) {
            expect(sessions.at(-1)).toBe("start")
            expect(post.mock.calls.at(-1)![1].position.x).toBe(7100)
        }
    } finally {
        clock.mockRestore()
        post.mockReset()
    }
})
it.each([true, false])("recupera uma única vez a sessão expirada no reenvio limitado (segunda abertura aceita: %s)", async (accepted) => {
    vi.useFakeTimers()
    post.mockReset()
    try {
        const c = { id: "c", me: { id: "b", userId: "b" } } as Campaign
        const refresh = vi.fn()
        const { result } = renderHook(() => useTokenRealtime(c, "s", 1, false, refresh))
        const cmd = { action: "move" as const, targets: [{ id: "t", revision: 1 }], position: { x: 1, y: 2 }, free: false }
        const latest = { ...cmd, position: { x: 42, y: 2 } }
        const expired = { data: { data: { rejected: "expired" } } }
        post.mockResolvedValueOnce({ data: { data: { ticket: "first" } } })
            .mockImplementationOnce(
                () => new Promise((resolve) => setTimeout(() => resolve({ data: { data: { drag: "a", accepted: false } } }), 1480)),
            )
            .mockResolvedValueOnce(expired)
            .mockResolvedValueOnce({ data: { data: { ticket: "second" } } })
            .mockResolvedValueOnce({ data: { data: { drag: "b", accepted } } })
            .mockResolvedValueOnce(expired)
        await act(async () => result.current.send(cmd))
        act(() => vi.advanceTimersByTime(1400))
        await act(async () => result.current.send(latest))
        await act(async () => {
            await vi.advanceTimersByTimeAsync(300)
        })
        expect(post.mock.calls.map(([, , config]) => config.headers["X-Gesture"])).toEqual([
            "reserve",
            "start",
            "a",
            "reserve",
            "start",
            ...(accepted ? [] : ["b"]),
        ])
        expect(post.mock.calls[4][1]).toEqual(latest)
        expect(result.current.offline).toBe(!accepted)
        expect(vi.getTimerCount()).toBe(0)
    } finally {
        vi.useRealTimers()
        post.mockReset()
    }
})
it.each(["parado", "atualizado", "cancelado", "desmontado"])(
    "reenvia a primeira prévia limitada apenas no arrasto ativo: %s",
    async (mode) => {
        vi.useFakeTimers()
        post.mockReset()
        try {
            const c = { id: "c", me: { id: "b", userId: "b" } } as Campaign
            const refresh = vi.fn()
            const { result, unmount } = renderHook(() => useTokenRealtime(c, "s", 1, false, refresh))
            const cmd = { action: "move" as const, targets: [{ id: "t", revision: 1 }], position: { x: 1, y: 2 }, free: false }
            post.mockResolvedValueOnce({ data: { data: { ticket: "t" } } })
                .mockResolvedValueOnce({ data: { data: { drag: "a", accepted: false } } })
                .mockResolvedValue({ data: { data: { synced: true } } })
            await act(async () => result.current.send(cmd))
            act(() => vi.advanceTimersByTime(49))
            expect(post).toHaveBeenCalledTimes(2)
            if (mode === "atualizado") result.current.send({ ...cmd, position: { x: 42, y: 2 } })
            if (mode === "cancelado") await act(async () => result.current.send(cmd, true))
            if (mode === "desmontado") unmount()
            if (mode === "cancelado" || mode === "desmontado") expect(vi.getTimerCount()).toBe(0)
            await act(async () => vi.advanceTimersByTime(100))
            const frames = post.mock.calls.filter(([, , config]) => config.headers["X-Cancel"] === "0")
            if (mode === "cancelado" || mode === "desmontado") expect(frames).toHaveLength(0)
            else {
                expect(frames).toHaveLength(1)
                expect(frames[0][1].position.x).toBe(mode === "parado" ? 1 : 42)
            }
        } finally {
            vi.useRealTimers()
            post.mockReset()
        }
    },
)
it("aceita a maior sequência mesmo quando o GET mais antigo termina por último e desconta a idade do TTL", async () => {
    vi.useFakeTimers()
    try {
        const c = { id: "c", me: { id: "b", userId: "b" } } as Campaign
        const refresh = vi.fn()
        const { result } = renderHook(() => useTokenRealtime(c, "s", 1, false, refresh))
        const frame = {
            campaignId: "c",
            sceneId: "s",
            version: 1,
            memberId: "a",
            kind: "move",
            sequence: 2,
            at: 60,
            deliveredAt: 80,
            items: [],
        }
        let finish!: (value: unknown) => void
        get.mockReturnValueOnce(
            new Promise((resolve) => {
                finish = resolve
            }),
        ).mockResolvedValueOnce({ data: { data: frame } })
        const first = listeners.get(events.preview)!({ ...frame, sequence: 1 })
        vi.advanceTimersByTime(60)
        const second = listeners.get(events.preview)!(frame)
        vi.advanceTimersByTime(20)
        await act(async () => {
            await second
        })
        expect(result.current.frames[0].sequence).toBe(2)
        vi.advanceTimersByTime(130)
        await act(async () => {
            finish({ data: { data: { ...frame, sequence: 3, at: 180, deliveredAt: 210 } } })
            await first
        })
        expect(result.current.frames[0].sequence).toBe(3)
        act(() => vi.advanceTimersByTime(1290))
        expect(result.current.frames).toHaveLength(0)
    } finally {
        vi.useRealTimers()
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
