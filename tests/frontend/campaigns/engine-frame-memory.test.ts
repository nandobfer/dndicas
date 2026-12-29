import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { FrameMemory, MEMORY_EVERY, type DesktopReading } from "@/features/campaigns/engine/frame-memory"

let clock = 0,
    heap: number | undefined
beforeEach(() => {
    clock = 1000
    heap = undefined
    vi.spyOn(performance, "now").mockImplementation(() => clock)
    Object.defineProperty(performance, "memory", { configurable: true, get: () => (heap === undefined ? undefined : { usedJSHeapSize: heap }) })
})
afterEach(() => {
    Reflect.deleteProperty(performance, "memory")
    vi.restoreAllMocks()
})
const held = { active: 10, reserved: 20, kept: 30, estimated: 400 }
const later = () => void (clock += MEMORY_EVERY)

it("guarda o pico de cada fonte sem somar fontes, e o que falta é indisponível", () => {
    let wasm: number | null = null
    const memory = new FrameMemory(() => wasm, () => held)
    memory.sample()
    expect(memory.snapshot()).toEqual({
        readings: 1,
        failures: 0,
        sources: { heap: null, wasm: null, managed: { current: 60, peak: 60 }, graphics: { current: 400, peak: 400 }, app: null, webview: null },
    })
    heap = 900
    wasm = 0
    later()
    memory.sample()
    heap = 500
    later()
    memory.sample()
    expect(memory.snapshot().sources).toMatchObject({ heap: { current: 500, peak: 900 }, wasm: { current: 0, peak: 0 } })
})
it("não lê a cada quadro", () => {
    const read = vi.fn(() => held),
        memory = new FrameMemory(() => null, read)
    for (let i = 0; i < 60; i++) memory.sample()
    expect(read).toHaveBeenCalledOnce()
    later()
    memory.sample()
    expect(read).toHaveBeenCalledTimes(2)
})
it("no aplicativo, a resposta que chega depois de zerar é descartada", async () => {
    let answer!: (value: Awaited<ReturnType<NonNullable<DesktopReading>>>) => void
    const memory = new FrameMemory(() => null, () => held, () => new Promise((resolve) => (answer = resolve)))
    memory.sample()
    const old = answer
    memory.clear()
    memory.sample()
    old({ app: 1, webview: 2 })
    await Promise.resolve()
    expect(memory.snapshot().sources.app).toBeNull()
    answer({ app: 7, webview: undefined })
    await vi.waitFor(() => expect(memory.snapshot().sources.app).toEqual({ current: 7, peak: 7 }))
    expect(memory.snapshot().sources.webview).toBeNull()
})
it("falha de leitura é contada e não chega ao desenho", async () => {
    const broken = new FrameMemory(() => {
        throw new Error("wasm")
    }, () => held)
    expect(() => broken.sample()).not.toThrow()
    expect(broken.snapshot().failures).toBe(1)
    const refused = new FrameMemory(() => null, () => held, () => Promise.reject(new Error("app")))
    refused.sample()
    await vi.waitFor(() => expect(refused.snapshot().failures).toBe(1))
})
it("depois de zerar, só aceita do aplicativo o que começar dali em diante", () => {
    const desktop = vi.fn<DesktopReading>(() => null),
        memory = new FrameMemory(() => null, () => held, desktop)
    memory.sample()
    clock = 1700
    memory.clear()
    memory.sample()
    expect(desktop.mock.calls).toEqual([[-Infinity], [1700]])
})
