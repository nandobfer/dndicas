/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { SightUsage, type SightFrame, type SightWatch } from "@/features/campaigns/engine/sight-telemetry"

let usage: SightUsage, watch: SightWatch, clock: number
beforeEach(() => {
    clock = 1000
    vi.spyOn(performance, "now").mockImplementation(() => clock)
    usage = new SightUsage()
    watch = usage.watch()
})
afterEach(() => {
    watch.stop()
    vi.restoreAllMocks()
})
const rust = () => usage.snapshot().engines.rust
function frame({ areas = 1, gap = 10, ...patch }: Partial<SightFrame> & { areas?: number; gap?: number } = {}) {
    clock += gap
    for (let i = 0; i < areas; i++) watch.area("rust", 2)
    watch.seen({ ms: 4, reduced: 0, refined: 0, pending: false, painted: areas > 0, shared: false, dark: false, ...patch })
    watch.drawn()
}

it("um quadro conta uma vez, e o repouso não conta", () => {
    frame({ areas: 6, reduced: 6 })
    for (let i = 0; i < 5; i++) frame({ areas: 0 })
    frame({ ms: 9, refined: 2 })
    expect([rust().areas?.count, rust().frames?.count, rust().slow, rust().reduced, rust().refined]).toEqual([7, 2, 1, 6, 2])
    expect(usage.snapshot().engines.classic.frames).toBeNull()
})
it("a conferência com o clássico não entra no custo do quadro", () => {
    watch.checked(20)
    frame({ ms: 23 })
    expect([rust().frames?.worst, rust().slow]).toEqual([3, 0])
    frame({ ms: 5 })
    expect(rust().frames?.worst).toBe(5)
})
it("separa visão individual, compartilhada e no escuro por período", () => {
    frame()
    frame({ dark: true })
    frame({ dark: true })
    frame({ shared: true })
    frame({ shared: true, gap: 60_000 })
    expect(usage.snapshot()).toMatchObject({ windows: { own: 1, shared: 2 }, dark: 1 })
})
it("mede da mudança recebida ao desenho; a que não altera a tela e a substituída não viram atraso", () => {
    watch.changed()
    frame({ gap: 30 })
    expect(rust().delays).toMatchObject({ count: 1, worst: 30 })
    watch.changed()
    frame({ areas: 0 })
    frame({ gap: 500 })
    expect(rust().delays?.count).toBe(1)
    watch.changed()
    watch.changed()
    frame()
    expect([rust().delays?.count, usage.snapshot().dropped]).toEqual([2, 1])
})
it("a mudança que só cobre a tela é medida no motor que a pintou, e vira perda quando nenhum pintou", () => {
    watch.changed()
    frame({ areas: 0, painted: true })
    expect(usage.snapshot().dropped).toBe(1)
    frame()
    watch.changed()
    frame({ areas: 0, painted: true, gap: 40 })
    expect([rust().delays, rust().frames?.count, usage.snapshot().dropped]).toMatchObject([{ count: 1, worst: 40 }, 1, 1])
})
it("com a aba oculta nada é contado, e zerar tira da conta o que estava em curso", () => {
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true)
    document.dispatchEvent(new Event("visibilitychange"))
    watch.changed()
    frame()
    expect(rust().areas).toBeNull()
    hidden.mockReturnValue(false)
    watch.changed()
    watch.area("rust", 1)
    watch.seen({ ms: 1, reduced: 0, refined: 0, pending: false, painted: true, shared: false, dark: false })
    usage.clear()
    watch.drawn()
    expect(usage.snapshot()).toMatchObject({ dropped: 0, windows: { own: 0 }, engines: { rust: { frames: null, delays: null } } })
})
it("o relógio quebrado não chega ao desenho", () => {
    vi.mocked(performance.now).mockImplementation(() => {
        throw new Error("sem relógio")
    })
    expect(() => (watch.changed(), watch.area("rust", 1), watch.drawn())).not.toThrow()
})
