/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { ComposedFrame } from "@/features/campaigns/engine/compose"
import { DICE_LIMITS, DICE_RECOVER_MS, DiceEffects } from "@/features/campaigns/engine/dice-effects"
import { DiceUsage } from "@/features/campaigns/engine/dice-telemetry"

let effects: DiceEffects, usage: DiceUsage, hidden: boolean
beforeEach(() => {
    vi.useFakeTimers()
    hidden = false
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden)
    usage = new DiceUsage()
    effects = new DiceEffects(usage)
})
afterEach(() => {
    effects.reset()
    vi.useRealTimers()
    vi.restoreAllMocks()
})
/** `count` quadros da mesa, um a cada `gap` ms. */
function frames(count: number, waited: number, extra: Partial<ComposedFrame> = {}, gap = Math.max(16, waited)) {
    for (let i = 0; i < count; i++) {
        vi.advanceTimersByTime(gap)
        effects.frame({ kind: "rust", ms: 3, waited, moved: true, full: false, ...extra })
    }
}
const roll = (id: string, dice = 1) => effects.admit(id, dice, "full")
/** Rola, trava a mesa e retira os dados. */
function strain(id: string) {
    const { level } = roll(id)
    frames(30, 60)
    effects.removed(id)
    return level
}

it("arrastar o mapa com folga, mesmo a 30 Hz ou com um tranco isolado, mantém o 3D completo", () => {
    roll("a")
    frames(60, 17)
    frames(60, 34)
    frames(1, 300)
    frames(20, 17)
    expect(effects.level()).toBe("full")
})
it("a lentidão sustentada desce um nível por vez, e só a do nível em uso conta", () => {
    expect(strain("a")).toBe("full")
    expect(effects.level()).toBe("economic")
    expect(strain("b")).toBe("economic")
    expect(effects.level()).toBe("numeric")
    expect(roll("c")).toEqual({ level: "numeric", evict: [] })
    expect(usage.snapshot().reductions).toBe(2)
})
it("desenho caro também reduz, mesmo sem atraso do quadro", () => {
    roll("a")
    frames(60, 17, { ms: 20 })
    expect(effects.level()).toBe("economic")
})
it("o mapa lento sem dados no ar não tira efeito nem conta contra a rolagem seguinte", () => {
    frames(60, 60)
    expect(effects.level()).toBe("full")
    roll("a")
    frames(2, 60)
    expect(effects.level()).toBe("full")
})
it("volta um nível por vez depois de estável, e espera mais quando a lentidão retorna logo", () => {
    strain("a")
    strain("b")
    vi.advanceTimersByTime(DICE_RECOVER_MS)
    expect(effects.level()).toBe("economic")
    vi.advanceTimersByTime(DICE_RECOVER_MS)
    expect(effects.level()).toBe("full")
    strain("c")
    vi.advanceTimersByTime(DICE_RECOVER_MS)
    expect(effects.level()).toBe("economic")
    vi.advanceTimersByTime(DICE_RECOVER_MS)
    expect(effects.level()).toBe("full")
    expect(usage.snapshot()).toMatchObject({ reductions: 3, recoveries: 3 })
    expect(vi.getTimerCount()).toBe(0)
})
it("não recupera com a página oculta nem com a mesa ainda lenta", () => {
    strain("a")
    hidden = true
    vi.advanceTimersByTime(DICE_RECOVER_MS * 2)
    expect(effects.level()).toBe("economic")
    hidden = false
    frames(400, 60)
    expect(effects.level()).toBe("economic")
    vi.advanceTimersByTime(DICE_RECOVER_MS)
    expect(effects.level()).toBe("full")
})
it("com o teto econômico, a lentidão leva direto ao numérico", () => {
    expect(effects.admit("a", 1, "economic").level).toBe("economic")
    frames(30, 60)
    expect(effects.level()).toBe("numeric")
})
it("limita lançamentos e dados em movimento, sem dividir um lançamento", () => {
    for (let i = 0; i < DICE_LIMITS.full.rolling; i++) expect(roll(`r${i}`).level).toBe("full")
    expect(roll("extra").level).toBe("numeric")
    effects.settled("r0")
    expect(roll("extra", 38).level).toBe("numeric")
    expect(roll("extra", 37)).toEqual({ level: "full", evict: ["r0"] })
    expect(usage.snapshot()).toMatchObject({ groups: 4, dice: 40, peakGroups: 4, peakDice: 40 })
})
it("no econômico, um lançamento por vez, e o teto numérico nunca pede lugar", () => {
    expect(effects.admit("a", 2, "economic").level).toBe("economic")
    expect(effects.admit("b", 1, "economic").level).toBe("numeric")
    effects.settled("a")
    expect(effects.admit("b", 21, "economic").level).toBe("numeric")
    expect(effects.admit("b", 20, "economic")).toEqual({ level: "economic", evict: ["a"] })
    effects.removed("b")
    expect(effects.admit("c", 1, "numeric").level).toBe("numeric")
    expect(usage.snapshot()).toMatchObject({ groups: 0, dice: 0 })
})
it("sair da mesa volta ao começo sem contar recuperação", () => {
    strain("a")
    const changed = vi.fn()
    effects.subscribe(changed)
    effects.reset()
    expect(effects.level()).toBe("full")
    expect(changed).toHaveBeenCalledOnce()
    expect(usage.snapshot().recoveries).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
})
