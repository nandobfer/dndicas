/** @vitest-environment happy-dom */
import { renderHook } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { DiagnosticCollection } from "@/features/campaigns/engine/diagnostic-transport"
import type { TableEngine } from "@/features/campaigns/engine/measurement"
import { useEngineTelemetry } from "@/features/campaigns/hooks/useEngineTelemetry"

const settings = vi.hoisted(() => ({ enabled: true, sampleRate: 1 }))
vi.mock("@nandobfer/integracoes/telemetria/react", () => ({ useTelemetry: () => ({ settings: () => ({ ...settings }) }) }))
vi.mock("@/features/telemetry/components/AppTelemetry", () => ({ usePublication: () => "pub" }))

const reply = { enabled: true, publication: "pub", available: true, now: 0, batch: null as string | null, accepted: 0, discarded: 0, confirmed: [] as string[], lost: [] as string[] },
    send = vi.fn(async () => Response.json({ success: true, data: { ...reply, now: Date.now() } }))
beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-29T17:30:00.000Z") })
    vi.stubGlobal("fetch", send)
})
afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

it("a telemetria desligada na página não corta a espera do que já saiu; sair da mesa corta", async () => {
    const collection = new DiagnosticCollection(),
        { rerender, unmount } = renderHook(() => useEngineTelemetry({ collection } as TableEngine, "c1"))
    await vi.advanceTimersByTimeAsync(0)
    collection.window.dropped()
    Object.assign(reply, { batch: "e1", accepted: 1 })
    await vi.advanceTimersByTimeAsync(60_000)
    settings.enabled = false
    rerender()
    expect(collection.snapshot()).toMatchObject({ phase: "off", waiting: true, lost: 0 })
    collection.window.dropped()
    expect(collection.window.take()).toEqual([])
    Object.assign(reply, { enabled: false, batch: null, accepted: 0, confirmed: ["e1"] })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(collection.snapshot()).toMatchObject({ phase: "off", waiting: false, confirmedAt: expect.any(Number), lost: 0 })

    settings.enabled = true
    Object.assign(reply, { enabled: true, confirmed: [] })
    rerender()
    await vi.advanceTimersByTimeAsync(0)
    expect(collection.snapshot().phase).toBe("on")
    unmount()
    const calls = send.mock.calls.length
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(send).toHaveBeenCalledTimes(calls)
})
