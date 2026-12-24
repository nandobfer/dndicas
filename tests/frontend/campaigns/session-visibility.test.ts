/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { QueryClient } from "@tanstack/react-query"
import { renderHook } from "@testing-library/react"
import { REVALIDATE_WITHIN, STALE_AFTER, TableSession } from "@/features/campaigns/table/realtime/session"
import { useTokenInteraction } from "@/features/campaigns/hooks/useTokenInteraction"
import { TableContext } from "@/features/campaigns/table/realtime/session"
import { createElement } from "react"
import { initialGrid } from "@/features/campaigns/maps/schema"
import type { Campaign } from "@/features/campaigns/types"
import type { Control } from "@/features/campaigns/components/maps/MapViewport"

const net = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn(), answer: true, sockets: [] as { onClose: () => void; destroy: () => void; reply: (data: object) => void; sent: { type: string; requestId?: string }[] }[] }))
vi.mock("@/lib/api", () => ({ api: { post: net.post, get: net.get } }))
vi.mock("@hocuspocus/provider", () => ({
    HocuspocusProvider: class {
        sent: { type: string; requestId?: string }[] = []
        destroy = vi.fn()
        onClose: () => void
        reply: (data: object) => void
        constructor(options: { onClose: () => void; onStateless: (m: { payload: string }) => void }) {
            this.onClose = options.onClose
            this.reply = (data) => options.onStateless({ payload: JSON.stringify(data) })
            net.sockets.push(this)
            options.onStateless({ payload: JSON.stringify({ type: "roster", members: [{ id: "x", member: "m" }], diceSince: 0 }) })
        }
        sendStateless(data: string) {
            this.sent.push(JSON.parse(data))
            const { type, requestId } = this.sent.at(-1)!
            if (net.answer && type === "combat-watch") this.reply({ type: "combat-state", snapshot: { actors: [] }, requestId })
        }
    },
}))
let hidden = false
const show = (value: boolean) => {
    hidden = value
    document.dispatchEvent(new Event("visibilitychange"))
}
beforeEach(() => {
    vi.useFakeTimers()
    hidden = false
    net.sockets.length = 0
    net.answer = true
    net.post.mockReset().mockResolvedValue({ data: { data: { url: "ws://mesa", name: "n", token: "t" } } })
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden)
})
afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})
async function connected(coarse = true) {
    vi.stubGlobal("matchMedia", () => ({ matches: coarse, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    const room = new TableSession({ id: "c", me: { id: "m", userId: "u" } } as Campaign, "s", 1, new QueryClient(), vi.fn())
    const stop = room.connect(true)
    await vi.waitFor(() => expect(net.sockets).toHaveLength(1))
    expect(room.ready).toBe(true)
    return { room, stop }
}
const visual = { kind: "pointer" as const, at: { x: 1, y: 1 } }

it("ocultar encerra o gesto e apaga o cursor; voltar logo mantém a mesma conexão sem repetir quadros", async () => {
    const { room, stop } = await connected()
    const cancel = (room.cancelCapture = vi.fn())
    room.begin(visual)
    room.gesture!.session = "g"
    room.update({ ...visual, at: { x: 9, y: 9 } })
    show(true)
    expect(cancel).toHaveBeenCalledOnce()
    expect(room.gesture).toBeUndefined()
    const sent = net.sockets[0].sent
    expect(sent.at(-1)).toMatchObject({ type: "cursor", point: null })
    const before = sent.length
    vi.advanceTimersByTime(STALE_AFTER - 1)
    show(false)
    await vi.advanceTimersByTimeAsync(REVALIDATE_WITHIN * 2)
    expect(sent.slice(before)).toContainEqual({ type: "combat-watch", requestId: expect.any(String) })
    expect(sent.slice(before).filter((m) => ["frame", "reserve"].includes(m.type))).toEqual([])
    expect(net.sockets).toHaveLength(1)
    expect(net.post).toHaveBeenCalledOnce()
    stop()
})
it("depois de 15 s oculta no aparelho de toque, renova o acesso com uma única conexão", async () => {
    const { stop } = await connected()
    show(true)
    vi.advanceTimersByTime(STALE_AFTER)
    show(false)
    window.dispatchEvent(new Event("pageshow"))
    await vi.waitFor(() => expect(net.sockets).toHaveLength(2))
    await vi.advanceTimersByTimeAsync(5000)
    expect(net.sockets).toHaveLength(2)
    expect(net.sockets[0].destroy).toHaveBeenCalledOnce()
    expect(net.post).toHaveBeenCalledTimes(2)
    stop()
})
it("a ressincronização para de enviar na hora e refaz a admissão uma vez, sem valer depois de sair da mesa", async () => {
    const { room, stop } = await connected()
    room.resync()
    expect(room.ready).toBe(false)
    expect(room.resumed).toBe(room.presentation)
    await vi.waitFor(() => expect(net.sockets).toHaveLength(2))
    await vi.advanceTimersByTimeAsync(20000)
    expect(net.sockets).toHaveLength(2)
    expect(net.sockets[0].destroy).toHaveBeenCalledOnce()
    expect(room.ready).toBe(true)
    stop()
    room.resync()
    await vi.advanceTimersByTimeAsync(20000)
    expect(net.sockets).toHaveLength(2)
})
it.each([true, false])("volta curta sem resposta da sala refaz a admissão uma vez (toque: %s)", async (coarse) => {
    const { room, stop } = await connected(coarse)
    net.answer = false
    show(true)
    vi.advanceTimersByTime(10000)
    show(false)
    await vi.advanceTimersByTimeAsync(REVALIDATE_WITHIN - 1)
    expect(net.sockets).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    await vi.waitFor(() => expect(net.sockets).toHaveLength(2))
    await vi.advanceTimersByTimeAsync(20000)
    expect(net.sockets).toHaveLength(2)
    expect(net.sockets[0].destroy).toHaveBeenCalledOnce()
    expect(net.post).toHaveBeenCalledTimes(2)
    expect(room.ready).toBe(true)
    stop()
})
it.each([
    ["uma atualização espontânea de combate", () => undefined],
    ["a resposta a uma checagem anterior", (first?: string) => first],
])("%s não confirma a volta: sem a resposta da checagem nova, refaz a admissão", async (_, requestId) => {
    const { room, stop } = await connected(false)
    const combat = (room.combat = vi.fn())
    net.answer = false
    const asked = () => net.sockets[0].sent.filter((m) => m.type === "combat-watch").map((m) => m.requestId)
    show(true)
    show(false)
    show(true)
    show(false)
    expect(new Set(asked()).size).toBe(2)
    net.sockets[0].reply({ type: "combat-state", snapshot: { actors: [] }, requestId: requestId(asked()[0]) })
    // O estado continua chegando ao combate; só não vale como confirmação.
    expect(combat).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(REVALIDATE_WITHIN - 1)
    expect(net.sockets).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    await vi.waitFor(() => expect(net.sockets).toHaveLength(2))
    expect(net.post).toHaveBeenCalledTimes(2)
    stop()
})
it("a resposta da checagem confirma mesmo depois de uma atualização espontânea", async () => {
    const { stop } = await connected(false)
    net.answer = false
    show(true)
    show(false)
    const [socket] = net.sockets
    socket.reply({ type: "combat-state", snapshot: { actors: [] } })
    socket.reply({ type: "combat-state", snapshot: { actors: [] }, requestId: socket.sent.at(-1)!.requestId })
    await vi.advanceTimersByTimeAsync(REVALIDATE_WITHIN * 2)
    expect(net.sockets).toHaveLength(1)
    stop()
})
it("esconder de novo antes da resposta não derruba a conexão em segundo plano", async () => {
    const { stop } = await connected(false)
    net.answer = false
    show(true)
    show(false)
    show(true)
    await vi.advanceTimersByTimeAsync(REVALIDATE_WITHIN * 2)
    expect(net.sockets).toHaveLength(1)
    net.answer = true
    show(false)
    await vi.advanceTimersByTimeAsync(REVALIDATE_WITHIN * 2)
    expect(net.sockets).toHaveLength(1)
    stop()
})
it("no computador, a aba em segundo plano confere a cena e mantém a conexão", async () => {
    const { stop } = await connected(false)
    show(true)
    vi.advanceTimersByTime(STALE_AFTER * 4)
    show(false)
    await vi.advanceTimersByTimeAsync(REVALIDATE_WITHIN * 2)
    expect(net.sockets[0].sent).toContainEqual({ type: "combat-watch", requestId: expect.any(String) })
    expect(net.sockets).toHaveLength(1)
    stop()
})
it("se a sala caiu enquanto oculta, reconecta na hora em vez de esperar o intervalo", async () => {
    const { stop } = await connected()
    net.post.mockRejectedValue(new Error("offline"))
    show(true)
    net.sockets[0].onClose()
    await vi.advanceTimersByTimeAsync(10000)
    const tries = net.post.mock.calls.length
    net.post.mockResolvedValue({ data: { data: { url: "ws://mesa", name: "n", token: "t" } } })
    show(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(net.post).toHaveBeenCalledTimes(tries + 1)
    await vi.waitFor(() => expect(net.sockets).toHaveLength(2))
    await vi.advanceTimersByTimeAsync(20000)
    expect(net.sockets).toHaveLength(2)
    stop()
    show(true)
    show(false)
    expect(net.post).toHaveBeenCalledTimes(tries + 1)
})
it("o toque não publica cursor e apaga uma vez o do mouse", () => {
    const canvas = document.createElement("canvas")
    const control = {
        element: () => canvas,
        camera: () => ({ x: 0, y: 0, zoom: 1 }),
        toWorldClient: (x: number, y: number) => ({ x, y }),
        invalidate: vi.fn(),
        register: () => vi.fn(),
        addTool: () => vi.fn(),
        focused: () => true,
    } as unknown as Control
    const room = new TableSession({ id: "c", me: { id: "m", userId: "u" }, members: [] } as unknown as Campaign, "s", 1, new QueryClient(), vi.fn())
    room.ready = true
    const cursor = vi.spyOn(room, "cursor")
    const actions = { items: [], selected: [], grid: initialGrid, owner: false, blocked: false, pan: false, select: vi.fn(), send: vi.fn(), commit: vi.fn(), escape: vi.fn(), shortcut: vi.fn() }
    const { unmount } = renderHook(() => useTokenInteraction(control, actions as unknown as Parameters<typeof useTokenInteraction>[1], []), {
        wrapper: ({ children }) => createElement(TableContext.Provider, { value: room }, children),
    })
    const move = (pointerType: string) => canvas.dispatchEvent(new PointerEvent("pointermove", { pointerType, clientX: 5, clientY: 6 }))
    move("touch")
    expect(cursor).not.toHaveBeenCalled()
    move("mouse")
    expect(cursor).toHaveBeenLastCalledWith({ x: 5, y: 6 })
    move("touch")
    move("touch")
    expect(cursor).toHaveBeenCalledTimes(2)
    expect(cursor).toHaveBeenLastCalledWith(null)
    unmount()
})
