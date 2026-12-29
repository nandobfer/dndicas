/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { LightUsage, type LightWatch } from "@/features/campaigns/engine/light-telemetry"

let usage: LightUsage, watch: LightWatch, clock: number
beforeEach(() => {
    clock = 1000
    vi.spyOn(performance, "now").mockImplementation(() => clock)
    usage = new LightUsage()
    watch = usage.watch()
})
afterEach(() => {
    watch.stop()
    vi.restoreAllMocks()
})
const engines = () => usage.snapshot().engines
/** Um quadro com `regions` recortes calculados, `gap` ms depois do anterior. */
function frame({ kind = "rust" as "rust" | "classic", regions = 1, gap = 10, pending = false, reduced = 0, refined = 0 } = {}) {
    clock += gap
    for (let i = 0; i < regions; i++) watch.region(kind, 2, 3, 60)
    watch.lit({ ms: 4, reduced, refined, pending })
    watch.drawn(5)
}

it("um quadro conta uma vez, com qualquer número de regiões", () => {
    frame({ regions: 6, reduced: 6 })
    frame({ regions: 2, refined: 2 })
    const { rust, classic } = engines()
    expect([rust.regions?.count, rust.lighting?.count, rust.draws?.count, rust.intervals?.count]).toEqual([8, 2, 2, 1])
    expect([rust.reduced, rust.refined]).toEqual([6, 2])
    expect([rust.lamps.few?.count, rust.walls.medium?.count, rust.lamps.one]).toEqual([8, 8, null])
    expect(classic.regions).toBeNull()
    expect(usage.snapshot().windows).toBe(1)
})
it("repouso e redesenhos sem luz nova não entram", () => {
    frame()
    for (let i = 0; i < 10; i++) frame({ regions: 0 })
    expect(engines().rust.draws?.count).toBe(1)
    // Outra mudança, muito depois: outro período, e a pausa entre eles não é quadro lento.
    frame({ gap: 5000 })
    expect(usage.snapshot().windows).toBe(2)
    expect([engines().rust.intervals, engines().rust.over30]).toEqual([null, 0])
})
it("quadros lentos contam nas duas faixas, inclusive quando o anterior deixou refinamento", () => {
    frame()
    frame({ gap: 20 })
    frame({ gap: 40, pending: true })
    frame({ gap: 400 })
    expect([engines().rust.over60, engines().rust.over30, usage.snapshot().windows]).toEqual([3, 2, 1])
})
it("separa os motores e nunca os soma", () => {
    frame()
    frame({ kind: "classic" })
    expect([engines().rust.draws?.count, engines().classic.draws?.count]).toEqual([1, 1])
})
it("com a aba oculta, nada é contado e o período termina", () => {
    frame()
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true)
    document.dispatchEvent(new Event("visibilitychange"))
    frame()
    hidden.mockReturnValue(false)
    frame()
    expect([engines().rust.draws?.count, usage.snapshot().windows, engines().rust.intervals]).toEqual([2, 2, null])
})
it("quadro interrompido entra como sem medida, e o relógio quebrado não chega ao desenho", () => {
    watch.region("rust", 1, 1, 0)
    watch.lit({ ms: 1, reduced: 0, refined: 0, pending: false })
    watch.stop()
    expect([usage.snapshot().dropped, engines().rust.draws]).toEqual([1, null])
    vi.mocked(performance.now).mockImplementation(() => {
        throw new Error("sem relógio")
    })
    watch.region("rust", 1, 1, 0)
    watch.lit({ ms: 1, reduced: 0, refined: 0, pending: false })
    expect(() => watch.drawn(1)).not.toThrow()
})
it("zerar limpa tudo e não deixa o quadro em curso voltar", () => {
    frame()
    watch.region("rust", 1, 1, 0)
    watch.lit({ ms: 1, reduced: 1, refined: 0, pending: false })
    usage.clear()
    watch.drawn(5)
    expect(usage.snapshot()).toMatchObject({ windows: 0, dropped: 0, engines: { rust: { regions: null, draws: null, reduced: 0 } } })
    frame()
    expect([usage.snapshot().windows, engines().rust.intervals]).toEqual([1, null])
})
it("a janela aberta é avisada no máximo duas vezes por segundo", () => {
    vi.useFakeTimers()
    vi.spyOn(performance, "now").mockImplementation(() => clock)
    const notify = vi.fn(),
        off = usage.subscribe(notify)
    for (let i = 0; i < 100; i++) frame()
    expect(notify).not.toHaveBeenCalled()
    vi.advanceTimersByTime(500)
    expect(notify).toHaveBeenCalledOnce()
    off()
    vi.useRealTimers()
})
