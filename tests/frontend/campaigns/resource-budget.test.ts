/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { RECOVER_MS, ResourceBudget } from "@/features/campaigns/engine/resource-budget"

const heap = (use?: number) =>
    Object.defineProperty(performance, "memory", { configurable: true, value: use === undefined ? undefined : { usedJSHeapSize: use * 1000, jsHeapSizeLimit: 1000 } })
const moved = vi.fn()
let budget: ResourceBudget
beforeEach(() => {
    vi.useFakeTimers()
    heap()
    vi.clearAllMocks()
    budget = new ResourceBudget(() => ({ bytes: 800, concurrency: 4 }), moved)
})
afterEach(() => {
    budget.reset()
    vi.useRealTimers()
    Reflect.deleteProperty(performance, "memory")
    vi.restoreAllMocks()
})

describe("redução", () => {
    it("um aperto resolvido com descarte não reduz; o segundo, logo depois, reduz", () => {
        budget.strain("decode", true)
        expect(budget.level()).toBe(0)
        vi.advanceTimersByTime(2000)
        budget.strain("decode", true)
        expect([budget.level(), budget.bytes, budget.concurrency, budget.ahead]).toEqual([1, 400, 2, false])
    })
    it("sem nada para descartar, reduz na hora e vai até o mínimo", () => {
        budget.strain("context", false)
        // A mesma rajada conta uma vez.
        budget.strain("context", false)
        expect(budget.level()).toBe(1)
        vi.advanceTimersByTime(1500)
        budget.strain("context", false)
        vi.advanceTimersByTime(1500)
        budget.strain("context", false)
        expect([budget.level(), budget.bytes, budget.concurrency]).toEqual([2, 200, 1])
        expect(moved.mock.calls).toEqual([[0, 1], [1, 2]])
    })
    it("lê o heap com intervalo, e sem a API não acusa nada", () => {
        expect(budget.tight()).toBe(false)
        heap(0.9)
        expect(budget.tight()).toBe(false)
        vi.advanceTimersByTime(5000)
        expect(budget.tight()).toBe(true)
    })
    it("heap quase cheio vai direto ao mínimo", () => {
        heap(0.96)
        budget.strain("heap", true)
        expect(budget.level()).toBe(2)
    })
})
describe("recuperação", () => {
    it("sobe um nível por vez, só depois do tempo estável", () => {
        heap(0.96)
        budget.strain("heap", false)
        heap(0.3)
        vi.advanceTimersByTime(RECOVER_MS - 1)
        expect(budget.level()).toBe(2)
        vi.advanceTimersByTime(1)
        expect(budget.level()).toBe(1)
        vi.advanceTimersByTime(RECOVER_MS)
        expect(budget.level()).toBe(0)
        expect(vi.getTimerCount()).toBe(0)
    })
    it("entre o limite de reduzir e o de voltar, fica onde está", () => {
        heap(0.9)
        budget.strain("heap", false)
        heap(0.8)
        vi.advanceTimersByTime(RECOVER_MS * 4)
        expect(budget.level()).toBe(1)
        heap(0.6)
        vi.advanceTimersByTime(RECOVER_MS)
        expect(budget.level()).toBe(0)
    })
    it("página oculta não recupera", () => {
        budget.strain("context", false)
        const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true)
        vi.advanceTimersByTime(RECOVER_MS * 2)
        expect(budget.level()).toBe(1)
        hidden.mockReturnValue(false)
        vi.advanceTimersByTime(RECOVER_MS)
        expect(budget.level()).toBe(0)
    })
    it("aperto que volta logo depois da recuperação dobra a espera", () => {
        budget.strain("context", false)
        vi.advanceTimersByTime(RECOVER_MS)
        expect(budget.level()).toBe(0)
        vi.advanceTimersByTime(2000)
        budget.strain("context", false)
        vi.advanceTimersByTime(RECOVER_MS)
        expect(budget.level()).toBe(1)
        vi.advanceTimersByTime(RECOVER_MS)
        expect(budget.level()).toBe(0)
    })
    it("sair da mesa volta ao normal e não deixa temporizador", () => {
        budget.strain("context", false)
        budget.reset()
        expect(budget.level()).toBe(0)
        expect(vi.getTimerCount()).toBe(0)
    })
})
