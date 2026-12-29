/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { installDesktop, removeDesktop } from "./fake-desktop"

beforeEach(() => vi.resetModules())
afterEach(() => {
    vi.useRealTimers()
    removeDesktop()
})

it("queda longa conta uma falha e a volta tardia não vira retomada", async () => {
    vi.useFakeTimers()
    const { signals } = installDesktop()
    const { DesktopTableWatch, RECONNECT_LIMIT } = await import("@/features/desktop/diagnostics")
    const watch = new DesktopTableWatch()
    watch.disconnected()
    watch.usable()
    watch.disconnected()
    await vi.advanceTimersByTimeAsync(RECONNECT_LIMIT * 3)
    watch.usable()
    await vi.advanceTimersByTimeAsync(0)
    vi.useRealTimers()
    await vi.waitFor(() => expect(signals()).toEqual(["table-usable", "connection-lost", "connection-failed"]))
})

it("sair da mesa durante a queda não deixa contagem pendente", async () => {
    vi.useFakeTimers()
    installDesktop()
    const { DesktopTableWatch } = await import("@/features/desktop/diagnostics")
    const watch = new DesktopTableWatch()
    watch.usable()
    watch.disconnected()
    watch.settle()
    expect(vi.getTimerCount()).toBe(0)
})

it("falha do coletor não chega a quem usa", async () => {
    const { invoke } = installDesktop({ desktop_diagnostics_mark: () => Promise.reject(new Error("parou")) })
    const { markDesktop } = await import("@/features/desktop/runtime")
    expect(() => markDesktop("table-usable")).not.toThrow()
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("desktop_diagnostics_mark", { signal: "table-usable" }, undefined))
})
