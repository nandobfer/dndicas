/** @vitest-environment happy-dom */
import { QueryClient } from "@tanstack/react-query"
import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Campaign } from "@/features/campaigns/types"
import { installDesktop, removeDesktop } from "./fake-desktop"

const net = vi.hoisted(() => ({ sockets: [] as { close: () => void }[] }))
vi.mock("@/lib/api", () => ({ api: { get: vi.fn(), post: vi.fn(async () => ({ data: { data: { url: "ws://mesa", name: "n", token: "t" } } })) } }))
vi.mock("@hocuspocus/provider", () => ({
    HocuspocusProvider: class {
        destroy = vi.fn()
        sendStateless = vi.fn()
        constructor({ onClose, onStateless }: { onClose: () => void; onStateless: (message: { payload: string }) => void }) {
            net.sockets.push({ close: onClose })
            onStateless({ payload: JSON.stringify({ type: "roster", members: [{ id: "x", member: "m" }], diceSince: 0 }) })
        }
    },
}))
beforeEach(() => {
    vi.resetModules()
    net.sockets.length = 0
})
afterEach(removeDesktop)
const up = { scene: "s", lost: false, disconnected: false }

async function table() {
    const { useTableTelemetry } = await import("@/features/campaigns/hooks/useTableTelemetry")
    return renderHook((state: typeof up) => useTableTelemetry(undefined, null, state), { initialProps: up })
}

it("conta a mesa utilizável, a queda e a retomada uma vez cada", async () => {
    const { signals } = installDesktop()
    const { result, rerender } = await table()
    act(() => result.current())
    act(() => result.current())
    rerender({ ...up, disconnected: true })
    rerender({ ...up, scene: "outra", disconnected: true })
    rerender(up)
    act(() => result.current())
    await vi.waitFor(() => expect(signals()).toEqual(["table-usable", "connection-lost", "connection-restored"]))
})

it("perder o acesso não conta como retomada", async () => {
    const { signals } = installDesktop()
    const { result, rerender } = await table()
    act(() => result.current())
    rerender({ ...up, disconnected: true })
    rerender({ ...up, lost: true, disconnected: true })
    rerender(up)
    act(() => result.current())
    await vi.waitFor(() => expect(signals()).toEqual(["table-usable", "connection-lost"]))
})

it("na web a mesa não chama nada nativo", async () => {
    const { result } = await table()
    expect(() => act(() => result.current())).not.toThrow()
    expect("__TAURI_INTERNALS__" in window).toBe(false)
})

it("a queda só do tempo real, com as consultas funcionando, conta a perda e a retomada", async () => {
    const { signals } = installDesktop()
    const { TableSession } = await import("@/features/campaigns/table/realtime/session")
    const { useTableTelemetry } = await import("@/features/campaigns/hooks/useTableTelemetry")
    const room = new TableSession({ id: "c", me: { id: "m", userId: "u" } } as Campaign, "s", 1, new QueryClient(), vi.fn())
    const { result, unmount } = renderHook(() => useTableTelemetry(undefined, room, up))
    const stop = room.connect(false)
    await vi.waitFor(() => expect(room.ready).toBe(true))
    act(() => result.current())
    net.sockets[0]!.close()
    expect(room.ready).toBe(false)
    await vi.waitFor(() => expect(signals()).toEqual(["table-usable", "connection-lost"]))
    await vi.waitFor(() => expect(net.sockets).toHaveLength(2))
    await vi.waitFor(() => expect(room.ready).toBe(true))
    act(() => result.current())
    await vi.waitFor(() => expect(signals()).toEqual(["table-usable", "connection-lost", "connection-restored"]))
    // Sair da mesa fecha a conexão sem contar queda.
    stop()
    unmount()
    await new Promise((resolve) => setTimeout(resolve))
    expect(signals()).toHaveLength(3)
})
