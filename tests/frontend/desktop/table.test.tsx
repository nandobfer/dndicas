/** @vitest-environment happy-dom */
import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { installDesktop, removeDesktop } from "./fake-desktop"

beforeEach(() => vi.resetModules())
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
