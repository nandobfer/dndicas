/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { ComposedFrame } from "@/features/campaigns/engine/compose"
import { DICE_LIMITS, DICE_RECOVER_MS, DiceEffects, type DiceLevel } from "@/features/campaigns/engine/dice-effects"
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
        effects.frame({ kind: "rust", ms: 3, waited, askedAt: performance.now() - waited, moved: true, full: false, ...extra })
    }
}
/** Pede lugar e, com ele, põe os dados na tela. */
function roll(id: string, dice = 1, ceiling: DiceLevel = "full") {
    const admitted = effects.admit(id, dice, ceiling)
    effects.started(id)
    return admitted
}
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
    expect(roll("a", 1, "economic").level).toBe("economic")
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
it.each([
    [700, 700],
    [1200, 1200],
    [2500, 2500],
    [700, 60],
])("um quadro a cada %i ms, com espera de %i ms, também reduz", (gap, waited) => {
    roll("a")
    frames(1, waited, {}, gap)
    expect(effects.level()).toBe("full")
    frames(3, waited, {}, gap)
    expect(effects.level()).toBe("economic")
})
it("trancos separados por mesa parada ou por quadros bons não somam", () => {
    roll("a")
    frames(5, 900, {}, 3000)
    expect(effects.level()).toBe("full")
    frames(5, 17)
    for (let i = 0; i < 5; i++) {
        frames(1, 900)
        frames(5, 17)
    }
    expect(effects.level()).toBe("full")
})
it("à espera do motor, o lugar está reservado, mas os quadros não são dos dados", () => {
    effects.admit("a", 40, "full")
    expect(effects.admit("b", 1, "full").level).toBe("numeric")
    frames(30, 60)
    expect(effects.level()).toBe("full")
    expect(usage.snapshot()).toMatchObject({ groups: 0, peakGroups: 0 })
    expect(usage.snapshot().frames.rust.partial).toMatchObject({ rolling: null, still: { count: 30 } })
    effects.started("a")
    frames(1, 60)
    expect(effects.level()).toBe("full")
    expect(usage.snapshot()).toMatchObject({ groups: 1, dice: 40, frames: { rust: { partial: { rolling: { count: 1 } } } } })
    effects.removed("a")
    effects.started("a")
    expect(usage.snapshot().groups).toBe(0)
})
it("o quadro que atravessa a entrada ou a saída dos dados não conta para nenhum dos lados", () => {
    const sample = () => usage.snapshot().frames.rust.partial
    effects.admit("a", 1, "full")
    vi.advanceTimersByTime(2200)
    effects.started("a")
    // Pedido 2,3 s antes, com o motor ainda a caminho.
    frames(1, 2300, {}, 100)
    expect(sample()).toMatchObject({ rolling: null, still: null })
    frames(1, 300)
    expect(effects.level()).toBe("full")
    expect(sample()).toMatchObject({ rolling: { count: 1, worst: 300 }, still: null })
    vi.advanceTimersByTime(200)
    effects.settled("a")
    frames(1, 300, {}, 100)
    expect(sample()).toMatchObject({ rolling: { count: 1 }, still: null })
    frames(1, 17)
    expect(sample()).toMatchObject({ rolling: { count: 1 }, still: { count: 1 } })
    // Só com quadros pedidos depois da entrada a lentidão volta a reduzir.
    roll("b")
    frames(2, 1100)
    expect(effects.level()).toBe("economic")
})
