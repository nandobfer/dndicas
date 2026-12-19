import { beforeEach, afterEach, expect, it, vi } from "vitest"
import { controller, diagnostic } from "@/features/hocuspocus/server/controller"
import { environment } from "@/features/hocuspocus/server/environment"
import { probeFailure, probePublic } from "@/features/hocuspocus/server/probe"
import { request } from "node:https"
import { EventEmitter } from "node:events"
vi.mock("node:https", () => ({ request: vi.fn() }))
import { closers, invalidateRooms } from "@/features/hocuspocus/server/lifecycle"

const f = vi.hoisted(() => ({ destroy: vi.fn(), send: vi.fn(), ready: true, denied: false, badKey: false, namespace: "dndicaspreview" }))
vi.mock("@/lib/integrations/config", () => ({
    getIntegrationConfig: async () => ({
        serverKey: "a".repeat(64),
        namespace: f.namespace,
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
            if (f.badKey) queueMicrotask(() => options.onAuthenticationFailed())
            else if (f.ready) options.onStateless({ payload: JSON.stringify({ type: "ready", protocol: 1 }) })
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
    f.badKey = false
    f.namespace = "dndicaspreview"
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
it("distingue origem, namespace e credencial sem expor a chave", async () => {
    const run = async (origin = environment().origin) =>
        (
            await diagnostic(
                new Request("https://example.org/", { method: "POST", headers: { origin }, body: JSON.stringify({ clientId: 1 }) }),
            )
        ).json()
    expect(await run("https://invalid.example")).toEqual({ code: "ORIGIN" })
    f.namespace = "dndicas"
    expect(await run()).toEqual({ code: "NAMESPACE" })
    f.namespace = "dndicaspreview"
    f.badKey = true
    expect(await run()).toEqual({ code: "KEY" })
    expect(closers.size).toBe(0)
})
it("distingue certificado, proxy sem upgrade e falha opaca", async () => {
    expect(probeFailure("CERT_HAS_EXPIRED")).toBe("TLS")
    expect(probeFailure("ECONNRESET")).toBe("PUBLIC")
    for (const [statusCode, signal, expected] of [
        [200, "", "PROXY"],
        [403, "", "PUBLIC"],
        [403, "origin-rejected", "ORIGIN"],
    ] as const) {
        const req = Object.assign(new EventEmitter(), {
            end: () => req.emit("response", { statusCode, headers: { "x-websocket-error": signal }, destroy: vi.fn() }),
        })
        vi.mocked(request).mockReturnValueOnce(req as unknown as ReturnType<typeof request>)
        expect(await probePublic("wss://mesa.example.org/ws", environment().origin)).toBe(expected)
    }
    expect(JSON.stringify(vi.mocked(request).mock.calls)).not.toContain("a".repeat(64))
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
