/** @vitest-environment happy-dom */
import { expect, it, vi, afterEach } from "vitest"
import { act, renderHook } from "@testing-library/react"
import { TableSession, TableContext } from "@/features/campaigns/table/realtime/session"
import { QueryClient } from "@tanstack/react-query"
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
it("mantém a prévia até a revisão renderizada e descarta só a operação recusada", () => {
    vi.useFakeTimers()
    const room = new TableSession(campaign, "s", 1, new QueryClient(), vi.fn())
    const control = {cancel: vi.fn()} as unknown as Control
    const h = renderHook((revision: number) => useToolRealtime({campaign, control, sceneId:"s", publication:1, draft:false, paused:false, drawingRevision:revision}), {initialProps: 1, wrapper: ({children}) => <TableContext.Provider value={room}>{children}</TableContext.Provider>})
    const send = (m: object) => room.receive({member:"q", ...m} as Parameters<TableSession["receive"]>[0])
    act(() => {
        for (const operation of ["a", "b"]) {
            send({type:"frame", session: operation, visual:{kind:"preview", shape:{kind:"line"}}})
            send({type:"finishing", operation, session: operation, visual:{kind:"preview", shape:{kind:"line"}}})
        }
        vi.advanceTimersByTime(3000)
    })
    expect(h.result.current.frames).toHaveLength(2)
    act(() => send({type:"discard", operation:"b"}))
    expect(h.result.current.frames.map(f=>f.id)).toEqual(["operation:a"])
    room.confirmDrawing("a", 2)
    h.rerender(2)
    expect(h.result.current.frames).toEqual([])
    const final = {kind:"preview", shape:{kind:"line", points:[at, {x:40,y:80}]}}
    act(() => {
        send({type:"frame", session:"s", visual:{kind:"preview", shape:{kind:"line"}}})
        vi.advanceTimersByTime(1800)
    })
    expect(h.result.current.frames).toEqual([])
    act(() => send({type:"finishing", operation:"c", session:"s", visual:final}))
    expect(h.result.current.frames[0].visual).toEqual(final)
    h.rerender(3) // HTTP antes de Yjs, sem nova mudança de revisão.
    act(() => room.confirmDrawing("c", 3))
    expect(h.result.current.frames).toEqual([])
    act(() => send({type:"finishing", operation:"c", session:"s", visual:final}))
    expect(h.result.current.frames).toEqual([])
    act(() => room.disconnect())
    expect(control.cancel).toHaveBeenCalled()
    h.unmount()
})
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
it.each(["antes", "depois"])("continua o gesto se a reserva falhar %s da gravação", async (when) => {
    vi.useFakeTimers()
    const requests: { requestId: string; previous?: string; retry: boolean }[] = []
    let stored: string | undefined
    m.post.mockImplementation(async (_, body) => {
        if (body.session === "reserve") {
            requests.push(body)
            if (requests.length === 1 && when === "antes") throw Error("sem envio")
            if (body.previous || (stored && stored !== body.requestId)) return { data: { data: { rejected: "superseded" } } }
            stored = body.requestId
            if (requests.length === 1) throw Error("resposta perdida")
            return { data: { data: { session: "s1" } } }
        }
        return { data: { data: { synced: true } } }
    })
    const h = setup(), latest = { ...visual, at: { x: 99, y: 100 } }
    await act(async () => h.result.current.begin(visual))
    act(() => h.result.current.update(latest))
    await act(async () => { await vi.advanceTimersByTimeAsync(700) })
    expect(requests).toHaveLength(2)
    expect(requests[0].requestId).toBeTruthy()
    expect(requests[1]).toEqual({ ...requests[0], retry: true })
    expect(m.post.mock.lastCall?.[1]).toMatchObject({ session: "s1", visual: latest })
    expect(h.result.current.offline).toBe(false)
    h.unmount()
})
it("mantém a ordem da régua na repetição após o ping da mesma aba", async () => {
    vi.useFakeTimers()
    let attempts = 0
    m.post.mockImplementation(async (_, body) => {
        if (body.session !== "reserve") return { data: { data: { synced: true } } }
        if (++attempts === 2) throw Error("sem envio")
        return { data: { data: { session: `s${attempts}` } } }
    })
    const h = setup()
    await act(async () => h.result.current.begin(visual))
    act(() => h.result.current.end({ kind: "ping", at }))
    await act(async () => { await vi.advanceTimersByTimeAsync(1800) })
    const measure = {
        kind: "measure" as const,
        points: [at, { x: 120, y: 30 }],
        options: { mode: "ruler" as const, angle: 60, range: 0, width: 1, snap: false },
    }
    await act(async () => h.result.current.begin(measure))
    await act(async () => { await vi.advanceTimersByTimeAsync(800) })
    const [ping, ruler, retry] = m.post.mock.calls.filter(([, body]) => body.session === "reserve").map(([, body]) => body)
    expect(ruler.order.tab).toBe(ping.order.tab)
    expect(ruler.order.generation).toBeGreaterThan(ping.order.generation)
    expect(retry).toEqual({ ...ruler, retry: true })
    expect(m.post.mock.lastCall?.[1]).toMatchObject({ session: "s3", visual: measure })
    h.unmount()
})
it("preserva a última sessão confirmada quando a reserva de recuperação falha", async () => {
    vi.useFakeTimers()
    m.post.mockResolvedValueOnce({ data: { data: { session: "s1" } } })
        .mockResolvedValueOnce({ data: { data: { rejected: "expired" } } })
        .mockRejectedValueOnce(Error("sem envio"))
        .mockResolvedValueOnce({ data: { data: { session: "s2" } } })
        .mockResolvedValue({ data: { data: { synced: true } } })
    const h = setup()
    await act(async () => h.result.current.begin(visual))
    await act(async () => { await vi.advanceTimersByTimeAsync(800) })
    const [first, recovery, retry] = m.post.mock.calls.filter(([, body]) => body.session === "reserve").map(([, body]) => body)
    expect(recovery.requestId).not.toBe(first.requestId)
    expect(retry).toEqual({ ...recovery, previous: "s1", retry: true })
    expect(m.post.mock.lastCall?.[1]).toMatchObject({ session: "s2", visual })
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
