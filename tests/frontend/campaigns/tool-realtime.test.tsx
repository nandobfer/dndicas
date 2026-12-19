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
it.each(["expired", "rede", "cancelado", "substituído", "pausado"])("recuperação do gesto: %s", async (reason) => {
    vi.useFakeTimers()
    let reservations = 0
    m.post.mockImplementation(async (_, body) => {
        if (body.session === "reserve") return { data: { data: { session: `s${++reservations}` } } }
        if (body.session === "s1" && body.visual) {
            await new Promise(resolve => setTimeout(resolve, 1700))
            if (reason === "rede") throw Error("rede")
            return { data: { data: { rejected: reason === "substituído" ? "superseded" : "expired" } } }
        }
        return { data: { data: { synced: true } } }
    })
    const h = setup(), latest = { ...visual, at: { x: 123, y: 456 } }
    await act(async () => h.result.current.begin(visual))
    act(() => h.result.current.update(latest))
    if (reason === "cancelado") act(() => h.result.current.end())
    if (reason === "pausado") {
        h.rerender(true)
        h.rerender(false)
    }
    await act(async () => { await vi.advanceTimersByTimeAsync(2600) })
    if (reason === "cancelado" || reason === "substituído" || reason === "pausado") expect(reservations).toBe(1)
    else {
        expect(reservations).toBe(2)
        expect(m.post.mock.calls.filter(([, body]) => body.session === "reserve")[1][1].previous).toBe("s1")
        expect(m.post.mock.calls.find(([, body]) => body.session === "s2")?.[1]).toEqual({ session: "s2", sequence: 1, visual: latest })
        expect(h.result.current.offline).toBe(false)
    }
    h.unmount()
})
it("não retoma a aba A após perda da resposta e início de gesto na aba B", async () => {
    vi.useFakeTimers()
    let session = "", reservations = 0
    m.post.mockImplementation(async (_, body) => {
        if (body.session === "reserve") {
            if (body.previous && body.previous !== session) return { data: { data: { rejected: "superseded" } } }
            session = `s${++reservations}`
            return { data: { data: { session } } }
        }
        if (body.session === "s1") throw Error("resposta perdida")
        return { data: { data: { synced: true } } }
    })
    const a = setup(), b = setup()
    await act(async () => a.result.current.begin(visual))
    await act(async () => b.result.current.begin(visual))
    await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    expect(session).toBe("s2")
    expect(m.post.mock.calls.filter(([, body]) => body.session === "reserve").map(([, body]) => body.previous)).toEqual([undefined, undefined, "s1"])
    expect(m.post.mock.calls.filter(([, body]) => body.session === "s2").length).toBeGreaterThan(1)
    a.unmount()
    b.unmount()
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
