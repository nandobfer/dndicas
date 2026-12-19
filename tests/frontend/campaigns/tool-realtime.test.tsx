/** @vitest-environment happy-dom */
import { expect, it, vi, afterEach } from "vitest"
import { act, renderHook } from "@testing-library/react"
import { CAMPAIGN_EVENTS } from "@/features/campaigns/constants"
import { useToolRealtime } from "@/features/campaigns/hooks/useToolRealtime"
import type { Campaign } from "@/features/campaigns/types"
import type { Control } from "@/features/campaigns/components/maps/MapViewport"
const m = vi.hoisted(() => ({
    events: new Map<string, (e: unknown) => void>(),
    post: vi.fn(),
    get: vi.fn(),
}))
vi.mock("@/lib/api", () => ({ api: { post: m.post, get: m.get } }))
vi.mock("@/lib/pusher/client", () => ({
    isPusherClientAvailable: () => true,
    getPusherClient: () => ({ connection: { bind: vi.fn(), unbind: vi.fn() } }),
    acquireChannel: () => ({
        bind: (k: string, f: (e: unknown) => void) => m.events.set(k, f),
        unbind: (k: string) => m.events.delete(k),
    }),
    releaseChannel: vi.fn(),
}))
const campaign = {
    id: "c",
    me: { id: "p", userId: "p" },
    accessVersion: 1,
} as Campaign
const at = { x: 10, y: 20 },
    visual = { kind: "pointer", at } as const
const setup = () => {
    const centerOn = vi.fn(),
        control = { centerOn } as unknown as Control
    const hook = renderHook(
        (paused: boolean) =>
            useToolRealtime({
                campaign,
                sceneId: "s",
                publication: 1,
                draft: false,
                paused,
                control,
            }),
        { initialProps: false },
    )
    return { ...hook, centerOn }
}
afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
})
it("renova o apontador parado e encerra ao desconectar", async () => {
    vi.useFakeTimers()
    m.post.mockResolvedValue({
        data: { data: { session: "abc", synced: true } },
    })
    const h = setup()
    await act(async () => h.result.current.begin(visual))
    await act(async () => vi.advanceTimersByTimeAsync(2200).then(() => {}))
    expect(m.post.mock.calls.length).toBeGreaterThan(3)
    h.rerender(true)
    expect(h.result.current.local).toBeNull()
    expect(m.post.mock.lastCall?.[1].visual).toBeUndefined()
    h.unmount()
})
it("mantém dois participantes, ignora cancelamento antigo e aplica foco uma vez", async () => {
    const h = setup()
    const signal = async (memberId: string, sequence: number, focus?: string, cancel = false) => {
        const e = {
            memberId,
            sequence,
            focus,
            cancel,
            campaignId: "c",
            sceneId: "s",
            version: 1,
            accessVersion: 1,
        }
        m.get.mockResolvedValue({
            data: { data: { ...e, visual, point: at, at: 10, deliveredAt: 20 } },
        })
        await act(async () => {
            m.events.get(CAMPAIGN_EVENTS.tools)?.(e)
        })
    }
    await signal("a", 2)
    await signal("b", 3)
    await signal("a", 1, undefined, true)
    expect(h.result.current.frames).toHaveLength(2)
    await signal("gm", 4, "id")
    await signal("gm", 4, "id")
    expect(h.centerOn).toHaveBeenCalledOnce()
    h.rerender(true)
    expect(h.result.current.frames).toEqual([])
    h.rerender(false)
    expect(h.result.current.frames).toEqual([])
    h.unmount()
})
