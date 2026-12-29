/** @vitest-environment happy-dom */
import { act, renderHook } from "@testing-library/react"
import { beforeEach, expect, it, vi } from "vitest"
import { TableEngine } from "@/features/campaigns/engine/measurement"
import { Rank } from "@/features/campaigns/engine/resources"
import { useTableResources } from "@/features/campaigns/hooks/useTableResources"
import { limitEffects, setQuality, useQuality } from "@/features/campaigns/table/quality"
import type { Campaign } from "@/features/campaigns/types"

const trim = vi.hoisted(() => vi.fn())
vi.mock("@/features/dice-roller/dice-box-loader", () => ({ trimDiceBoxPool: trim }))

const campaign = (patch: object = {}) => ({ id: "c", accessVersion: 1, me: { userId: "u", role: "player" }, ...patch }) as unknown as Campaign
const scene = (id: string) => ({ id, width: 100, height: 100 }) as never
let engine: TableEngine
beforeEach(() => {
    localStorage.clear()
    setQuality("high")
    trim.mockClear()
    engine = new TableEngine()
})
function open() {
    const usable = vi.fn()
    const hook = renderHook(
        ({ who, at, lost }) => ({ accept: useTableResources(engine, who, at, lost, usable), quality: useQuality() }),
        { initialProps: { who: campaign(), at: scene("a"), lost: false } },
    )
    return { ...hook, usable }
}

it("a falta de memória reduz o desenho sem tocar na preferência salva, e a saída devolve tudo", () => {
    const { result, unmount } = open()
    expect(result.current.quality).toMatchObject({ quality: "high", limited: false, effects: { blur: true, dice: true, video: true } })
    act(() => engine.resources.strain("context"))
    expect(trim).toHaveBeenCalledOnce()
    expect(result.current.quality).toMatchObject({ quality: "high", limited: true, effects: { density: 1.5, blur: false, dice: true } })
    expect(localStorage.getItem("dndicas:campaign-table-quality")).toBe("high")
    unmount()
    const after = renderHook(() => useQuality())
    expect(after.result.current).toMatchObject({ limited: false, effects: { blur: true } })
    engine.resources.budget.reset()
})
it("o limite nunca melhora a qualidade escolhida", () => {
    const low = { density: 1, blur: false, dice: false, video: false }
    expect(limitEffects(low, 1)).toEqual(low)
    expect(limitEffects({ blur: true, dice: true, video: true }, 0)).toEqual({ blur: true, dice: true, video: true })
})
it.each([
    ["papel", { who: campaign({ me: { userId: "u", role: "owner" } }) }],
    ["acesso", { who: campaign({ accessVersion: 2 }) }],
    ["perda da mesa", { lost: true }],
])("mudança de %s invalida o que foi aberto antes; trocar de cena, não", (_, patch) => {
    const { rerender } = open(),
        scope = engine.resources.scope(Rank.seen)
    rerender({ who: campaign(), at: scene("b"), lost: false })
    expect(scope.current).toBe(true)
    rerender({ who: campaign(), at: scene("b"), lost: false, ...patch })
    expect(scope.current).toBe(false)
})
it("a cena utilizável avisa a coleta e conclui a troca", () => {
    const { result, rerender, usable } = open()
    result.current.accept()
    rerender({ who: campaign(), at: scene("b"), lost: false })
    result.current.accept()
    result.current.accept()
    expect(usable).toHaveBeenCalledTimes(3)
    expect(engine.resources.usage.snapshot()).toMatchObject({ started: 1, completed: 1 })
})
