import { expect, it, vi } from "vitest"
import { DICE_MIN_SAMPLE, DiceUsage } from "@/features/campaigns/engine/dice-telemetry"
import { DicePresentation } from "@/features/campaigns/dice/presentation"
import { DiceEffects } from "@/features/campaigns/engine/dice-effects"
import type { Roll } from "@/features/campaigns/dice/schema"
import { rollDice } from "@/features/dice-roller/server/dice-engine"

const row = (quantity = 1) =>
    ({ sequence: 1, author: { name: "Lia", memberId: "m", primaryColor: "#fedcba" }, result: rollDice({ terms: [{ dice: "d20", quantity }], mode: "normal", modifier: 0 }, { randomInt: () => 7 }) }) as Roll
function stage() {
    const surface = { roll: vi.fn(), remove: vi.fn(), rest: vi.fn(), conclude: vi.fn(), dispose: vi.fn() },
        usage = new DiceUsage(),
        reveal = vi.fn(),
        effects = new DiceEffects(usage)
    return { surface, usage, reveal, effects, shows: new DicePresentation(surface, effects, usage, reveal) }
}

it("cada resultado conta e se revela uma vez, por mais conclusões que cheguem", () => {
    const { shows, usage, reveal, surface } = stage(),
        a = row(),
        b = row()
    expect(shows.play(a, 5000, "full", "preference")).toBe("full")
    expect(shows.play(b, 5000, "full", "preference")).toBe("full")
    shows.settled(a.result.rollId, [7])
    shows.settled(a.result.rollId)
    shows.settled(b.result.rollId)
    expect(reveal.mock.calls).toEqual([[a.result.rollId], [b.result.rollId]])
    expect(usage.snapshot()).toMatchObject({ eligible: 2, outcomes: { animated: 1, failure: 1, capacity: 0, preference: 0 }, groups: 0 })
    expect(surface.roll).toHaveBeenCalledTimes(2)
})
it("separa preferência, capacidade, ausência de dados e interrupção, sem tocar no 3D à toa", () => {
    const { shows, usage, surface } = stage(),
        flat = row()
    flat.result = { ...flat.result, terms: [], selectedD20: undefined }
    shows.play(row(), 5000, "numeric", "preference")
    shows.play(flat, 5000, "full", "preference")
    expect(surface.roll).not.toHaveBeenCalled()
    expect(shows.play(row(), 5000, "economic", "preference")).toBe("economic")
    expect(surface.roll).toHaveBeenLastCalledWith(expect.anything(), { color: "#fedcba", dwellMs: 5000, economic: true })
    expect(shows.play(row(), 5000, "economic", "preference")).toBe("numeric")
    shows.dispose()
    expect(usage.snapshot()).toMatchObject({ eligible: 4, outcomes: { preference: 1, none: 1, capacity: 1, interrupted: 1 }, groups: 0 })
})
it("a queda de qualidade no meio do lançamento guarda o motivo dela", () => {
    const { shows, usage, surface } = stage(),
        a = row()
    surface.conclude.mockImplementation(() => shows.settled(a.result.rollId))
    shows.play(a, 5000, "full", "capacity")
    shows.conclude("capacity")
    expect(usage.snapshot().outcomes).toMatchObject({ capacity: 1, failure: 0 })
})
it("compara só quadros equivalentes da mesma cena e avisa quando faltam", () => {
    const usage = new DiceUsage(),
        add = (count: number, rolling: boolean, waited: number, full = false) => {
            for (let i = 0; i < count; i++) usage.frame("rust", full, rolling, waited)
        }
    add(DICE_MIN_SAMPLE, true, 21)
    add(DICE_MIN_SAMPLE - 1, false, 17)
    add(DICE_MIN_SAMPLE, false, 5, true)
    expect(usage.snapshot().frames.rust.partial.extra).toBeNull()
    add(1, false, 17)
    expect(usage.snapshot().frames.rust.partial).toMatchObject({ extra: 4, rolling: { count: DICE_MIN_SAMPLE } })
    expect(usage.snapshot().frames.rust.full.extra).toBeNull()
    usage.scene()
    expect(usage.snapshot().frames.rust.partial).toEqual({ rolling: null, still: null, extra: null })
})
it("Zerar no meio de uma rolagem não a conta pela metade nem a atrapalha", () => {
    const { shows, usage, reveal, effects } = stage(),
        a = row()
    shows.play(a, 5000, "full", "preference")
    effects.started(a.result.rollId)
    usage.clear()
    expect(usage.snapshot()).toMatchObject({ eligible: 0, groups: 1, peakGroups: 1 })
    shows.settled(a.result.rollId, [7])
    expect(reveal).toHaveBeenCalledOnce()
    expect(usage.snapshot()).toMatchObject({ eligible: 0, outcomes: { animated: 0 }, groups: 0 })
})
it("medida inválida e falha da coleta viram registro perdido, sem parar a rolagem", () => {
    const { shows, usage, reveal } = stage(),
        a = row()
    usage.frame("rust", true, false, NaN)
    expect(usage.snapshot().lost).toBe(1)
    const feed = (usage as unknown as { feed: { changed: () => void } }).feed
    vi.spyOn(feed, "changed").mockImplementation(() => {
        throw Error("coleta")
    })
    shows.play(a, 5000, "full", "preference")
    shows.settled(a.result.rollId, [7])
    expect(reveal).toHaveBeenCalledOnce()
})
