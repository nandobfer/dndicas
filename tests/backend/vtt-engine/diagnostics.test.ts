/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { Diagnostics, IDLE_MS, Sample, SAMPLE_SIZE, type Mix } from "@/features/vtt-engine/diagnostics"

let mix: Mix | null, wasm: number | null, hidden: boolean, d: Diagnostics, leave: () => void
beforeEach(() => {
    vi.useFakeTimers()
    mix = "rust"
    wasm = null
    hidden = false
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden)
    d = new Diagnostics(() => mix, () => wasm)
    leave = d.enter()
})
afterEach(() => {
    leave()
    vi.useRealTimers()
    vi.restoreAllMocks()
    Reflect.deleteProperty(performance, "memory")
})
/** Move a régua e desenha, um quadro a cada `every` ms. */
const move = (frames: number, every: number, draw = 2) => {
    for (let i = 0; i < frames; i++) {
        d.moved()
        vi.advanceTimersByTime(every)
        d.frame(draw)
    }
}
const rust = () => d.snapshot().frames.rust

it("o FPS vem dos quadros do Canvas, e o intervalo é separado do tempo de desenho", () => {
    move(11, 20, 3)
    expect(rust().fps).toBeCloseTo(50)
    expect(rust().intervals).toMatchObject({ count: 10, median: 20, p95: 20, worst: 20 })
    expect(rust().draws).toMatchObject({ count: 11, median: 3 })
    expect([rust().over60, rust().over30, rust().pauses]).toEqual([10, 0, 0])
})
it("percentis e pior valor olham a distribuição, e a memória da amostra tem limite", () => {
    const sample = new Sample()
    for (let i = 1; i <= 100; i++) sample.add(i)
    expect(sample.stats()).toEqual({ count: 100, total: 5050, median: 50, p95: 95, worst: 100 })
    for (let i = 0; i < SAMPLE_SIZE; i++) sample.add(1)
    expect(sample.stats()).toMatchObject({ count: 100 + SAMPLE_SIZE, median: 1, p95: 1, worst: 100 })
    expect(new Sample().stats()).toBeNull()
})
it("parada no meio não vira quadro lento, e em repouso não sobra temporizador", () => {
    move(3, 16)
    vi.advanceTimersByTime(IDLE_MS * 3)
    expect(d.snapshot().moving).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    d.frame(2)
    vi.advanceTimersByTime(5000)
    move(3, 16)
    expect(rust().intervals).toMatchObject({ count: 4, worst: 16 })
    expect(rust().pauses).toBe(0)
})
it("quadro pedido que demora a sair é pausa", () => {
    move(3, 16)
    d.moved()
    vi.advanceTimersByTime(180)
    d.frame(170)
    expect(rust()).toMatchObject({ pauses: 1, longestPause: 180, over30: 1 })
})
it("redesenho que não mostra movimento novo fica fora da amostra e do intervalo", () => {
    move(1, 16)
    mix = null
    vi.advanceTimersByTime(10)
    d.frame(9)
    mix = "rust"
    d.moved()
    vi.advanceTimersByTime(10)
    d.frame(2)
    expect(rust().draws).toMatchObject({ count: 2, worst: 2 })
    expect(rust().intervals).toMatchObject({ count: 1, worst: 20 })
})
it("aba oculta encerra a observação", () => {
    move(3, 16)
    hidden = true
    document.dispatchEvent(new Event("visibilitychange"))
    expect(d.snapshot().moving).toBe(false)
    d.moved()
    expect(d.snapshot().moving).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
})
it("cada motor tem a própria amostra, e Zerar limpa todas", () => {
    move(2, 16)
    d.rest()
    mix = "classic"
    move(3, 16)
    d.operation("grid", "rust", 0)
    d.operation("grid", "classic", 0.5)
    expect([rust().draws?.count, d.snapshot().frames.classic.draws?.count]).toEqual([2, 3])
    expect(d.snapshot().operations.grid.rust).toMatchObject({ count: 1, median: 0 })
    d.clear()
    expect(rust().draws).toBeNull()
    expect(d.snapshot().operations.grid.classic).toBeNull()
})
it("memória indisponível é nula, zero é zero, e o pico fica", () => {
    expect(d.snapshot().memory).toEqual({ heap: null, heapLimit: null, wasm: null, heapPeak: null, wasmPeak: null })
    const heap = { usedJSHeapSize: 0, jsHeapSizeLimit: 100 }
    Object.defineProperty(performance, "memory", { value: heap, configurable: true })
    d.clear()
    expect(d.snapshot().memory).toMatchObject({ heap: 0, heapLimit: 100, heapPeak: 0 })
    heap.usedJSHeapSize = 50
    wasm = 70
    d.operation("grid", "rust", 1)
    d.snapshot()
    heap.usedJSHeapSize = 20
    d.operation("grid", "rust", 1)
    expect(d.snapshot().memory).toMatchObject({ heap: 20, heapPeak: 50, wasm: 70, wasmPeak: 70 })
})
it("com a janela aberta, avisa no máximo duas vezes por segundo", () => {
    const notify = vi.fn(),
        stop = d.subscribe(notify)
    move(100, 10)
    expect(notify.mock.calls.length).toBeLessThanOrEqual(2)
    stop()
    d.rest()
    expect(vi.getTimerCount()).toBe(0)
})
