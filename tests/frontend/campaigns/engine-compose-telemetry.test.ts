/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { COMPOSE_PAUSE_MS, COMPOSE_PERIOD_MS, ComposeUsage } from "@/features/campaigns/engine/compose-telemetry"

const whole = { full: true, regions: 1, area: 100, reused: 0 },
    part = { full: false, regions: 2, area: 100, reused: 80 }
let hidden = false,
    usage: ComposeUsage,
    leave: () => void
beforeEach(() => {
    vi.useFakeTimers()
    hidden = false
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden)
    usage = new ComposeUsage()
    leave = usage.enter()
})
afterEach(() => {
    leave()
    vi.useRealTimers()
    vi.restoreAllMocks()
})
/** O relatório é relido no máximo a cada atualização da janela. */
const report = () => {
    const off = usage.subscribe(() => {})
    off()
    return usage.snapshot()
}

it("uma interação conta uma vez, por mais quadros que tenha, e o repouso não conta", () => {
    for (let i = 0; i < 30; i++) {
        usage.composed("rust", 2, 5, [part, part])
        vi.advanceTimersByTime(100)
    }
    expect(report().rust).toMatchObject({ finished: 0, frames: { count: 30 } })
    vi.advanceTimersByTime(COMPOSE_PERIOD_MS)
    vi.advanceTimersByTime(60_000)
    expect(report().rust).toMatchObject({ finished: 1, interrupted: 0, pauses: 0, partial: 30, full: 0, regions: 120, reused: 0.8 })
    expect(vi.getTimerCount()).toBe(0)
})
it("a interação é de quem a abriu, e os quadros, de quem os desenhou", () => {
    usage.composed("rust", 2, 5, [part, whole])
    usage.composed("classic", 4, 5, [whole, whole])
    vi.advanceTimersByTime(COMPOSE_PERIOD_MS)
    expect(report()).toMatchObject({ rust: { finished: 1, partial: 1, full: 0, regions: 2 }, classic: { finished: 0, full: 1, reused: 0 } })
})
it("interromper encerra sem contar como concluída, e só uma vez", () => {
    usage.composed("rust", 2, 5, [part])
    usage.interrupt()
    usage.interrupt()
    vi.advanceTimersByTime(COMPOSE_PERIOD_MS)
    expect(report().rust).toMatchObject({ finished: 0, interrupted: 1 })
})
it("conta a pausa acima do limite e deixa de fora a aba oculta e a espera por ela", () => {
    vi.advanceTimersByTime(1000)
    usage.composed("rust", 2, COMPOSE_PAUSE_MS, [part])
    usage.composed("rust", 2, COMPOSE_PAUSE_MS + 1, [part])
    hidden = true
    usage.composed("rust", 2, 5, [part])
    hidden = false
    document.dispatchEvent(new Event("visibilitychange"))
    vi.advanceTimersByTime(10)
    usage.composed("rust", 2, 500, [part])
    expect(report()).toMatchObject({ dropped: 2, rust: { pauses: 1, frames: { count: 2 } } })
})
it("uma falha da coleta vira registro perdido e não chega ao desenho", () => {
    expect(() => usage.composed("rust", 2, 5, null as never)).not.toThrow()
    expect(report().dropped).toBe(1)
})
it("Zerar volta ao começo, inclusive a interação aberta", () => {
    usage.composed("rust", 2, 5, [part])
    usage.clear()
    vi.advanceTimersByTime(COMPOSE_PERIOD_MS)
    expect(report()).toMatchObject({ dropped: 0, rust: { frames: null, finished: 0, reused: null } })
})
