import { beforeEach, afterEach, expect, it, vi } from "vitest"
import { controller } from "@/features/hocuspocus/server/controller"
import { closers, invalidateRooms } from "@/features/hocuspocus/server/lifecycle"

const f = vi.hoisted(() => ({ destroy: vi.fn(), send: vi.fn(), ready: true, denied: false }))
vi.mock("@/lib/integrations/config", () => ({
    getIntegrationConfig: async () => ({
        serverKey: "a".repeat(64),
        namespace: "dndicaspreview",
        internalUrl: "http://hocuspocus:1234",
        publicUrl: "wss://mesa.example.org/ws",
    }),
}))
vi.mock("@hocuspocus/provider", () => ({
    HocuspocusProvider: class {
        synced = true
        hasUnsyncedChanges = false
        destroy = f.destroy
        constructor(private options: { onStateless: (event: { payload: string }) => void; onAuthenticationFailed: () => void }) {
            if (f.ready) options.onStateless({ payload: JSON.stringify({ type: "ready", protocol: 1 }) })
        }
        sendStateless(body: string) {
            f.send(body)
            const m = JSON.parse(body)
            if (m.type === "grant")
                this.options.onStateless({
                    payload: JSON.stringify({
                        requestId: m.requestId,
                        type: f.denied ? "denied" : "granted",
                        id: "opaque",
                        until: Date.now() + 30000,
                        token: "ticket",
                    }),
                })
        }
    },
}))
beforeEach(() => {
    vi.clearAllMocks()
    f.ready = true
    f.denied = false
    vi.stubGlobal(
        "fetch",
        vi.fn(async () => Response.json({ ok: true, protocol: 1, hocuspocus: "4.11.0" })),
    )
})
afterEach(() => {
    invalidateRooms()
    vi.unstubAllGlobals()
    vi.useRealTimers()
})
it("entrega apenas o ingresso e encerra o controlador na rotação", async () => {
    const end = vi.fn(),
        link = await controller("mesa", vi.fn(), end)
    const grant = await link.grant(42, false)
    expect(grant).toMatchObject({ id: "opaque", token: "ticket", url: "wss://mesa.example.org/ws" })
    expect(JSON.stringify([grant, f.send.mock.calls])).not.toContain("a".repeat(64))
    f.denied = true
    await expect(link.grant(42, true)).rejects.toThrow("Ingresso recusado")
    invalidateRooms()
    await Promise.resolve()
    expect(end).toHaveBeenCalledOnce()
    expect(f.destroy).toHaveBeenCalledOnce()
    expect(closers.size).toBe(0)
    await expect(link.grant(3, true)).rejects.toThrow()
})
it("não aceita synced sem ready", async () => {
    vi.useFakeTimers()
    f.ready = false
    const rejected = expect(controller("mesa", vi.fn(), vi.fn())).rejects.toThrow("sincronização")
    await vi.advanceTimersByTimeAsync(6100)
    await rejected
    expect(f.send).not.toHaveBeenCalled()
    expect(closers.size).toBe(0)
})
it("recusa protocolo incompatível antes da conexão interna", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ok: true, protocol: 2 }))
    await expect(controller("mesa", vi.fn(), vi.fn())).rejects.toThrow("Protocolo")
    expect(closers.size).toBe(0)
})
