/** @vitest-environment happy-dom */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { Rank, TableResources, type Item, type Scope } from "@/features/campaigns/engine/resources"

let table: TableResources
const wake = vi.fn()
beforeEach(() => {
    vi.clearAllMocks()
    table = new TableResources(() => ({ bytes: 100, concurrency: 2 }))
})
/** Reserva e conclui. Devolve o fechamento do recurso. */
function hold(scope: Scope, bytes: number, rank: Rank = scope.rank, order = 0) {
    const item = scope.resources.reserve(scope, bytes, rank, order, wake),
        close = vi.fn()
    if (typeof item === "string") throw Error(item)
    expect(scope.resources.settle(item, close)).toBe(true)
    return { item, close }
}

describe("orçamento da mesa inteira", () => {
    it("mesa e Preparação dividem os bytes: a mesa tira da Preparação, e nunca o contrário", () => {
        const map = table.scope(Rank.seen),
            preparation = table.scope(Rank.preparation)
        const other = hold(preparation, 60)
        const own = hold(map, 80)
        expect(other.close).toHaveBeenCalledOnce()
        expect(table.used).toBe(80)
        expect(table.reserve(preparation, 60, Rank.preparation, 0, wake)).toBe("full")
        expect(own.close).not.toHaveBeenCalled()
    })
    it("a reserva conta antes de terminar, e a vez é da mesa inteira", () => {
        const a = table.scope(Rank.seen),
            b = table.scope(Rank.preparation)
        table.reserve(a, 10, Rank.seen, 0, wake)
        const second = table.reserve(b, 10, Rank.preparation, 0, wake) as Item
        expect(table.used).toBe(20)
        expect(table.reserve(a, 10, Rank.seen, 0, wake)).toBe("busy")
        expect(wake).not.toHaveBeenCalled()
        table.settle(second, vi.fn())
        expect(wake).toHaveBeenCalledOnce()
    })
    it("entre iguais, quem chegou fica: o excedente espera sem tirar ninguém", () => {
        const a = table.scope(Rank.seen),
            b = table.scope(Rank.seen)
        const first = hold(a, 80)
        for (let i = 0; i < 10; i++) expect(table.reserve(b, 80, Rank.seen, 0, wake)).toBe("full")
        expect(first.close).not.toHaveBeenCalled()
        expect(wake).not.toHaveBeenCalled()
        a.close()
        expect(wake).toHaveBeenCalledOnce()
        expect(table.reserve(b, 80, Rank.seen, 0, wake)).not.toBe("full")
    })
    it("tira primeiro o parado há mais tempo e, depois, o mais longe da tela", () => {
        const map = table.scope(Rank.seen)
        const near = hold(map, 25, Rank.ahead, 1),
            far = hold(map, 25, Rank.ahead, 9),
            old = hold(map, 25, Rank.idle),
            recent = hold(map, 25, Rank.idle)
        const closed = () => [near, far, old, recent].map(({ close }) => close.mock.calls.length)
        hold(map, 25)
        expect(closed()).toEqual([0, 0, 1, 0])
        hold(map, 25)
        expect(closed()).toEqual([0, 0, 1, 1])
        hold(map, 25)
        expect(closed()).toEqual([0, 1, 1, 1])
    })
    it("um fechamento que falha não impede os outros", () => {
        const map = table.scope(Rank.seen),
            item = hold(map, 50),
            next = hold(map, 50)
        item.close.mockImplementation(() => {
            throw Error("fechado")
        })
        map.close()
        expect(next.close).toHaveBeenCalledOnce()
        expect(table.used).toBe(0)
    })
})
describe("donos", () => {
    it("o fechamento repetido ou atrasado de A não alcança a nova A", () => {
        const before = table.scope(Rank.seen),
            old = before.track("token", 10)
        before.close()
        const now = table.scope(Rank.seen),
            { close } = hold(now, 30)
        now.track("token", 7)
        before.close()
        old.release()
        old.resize(500)
        expect(close).not.toHaveBeenCalled()
        expect(table.usage.snapshot()).toMatchObject({ active: 30, estimated: 7 })
    })
    it("o trabalho de um dono fechado ocupa lugar até chegar e é recusado", () => {
        const map = table.scope(Rank.seen),
            item = table.reserve(map, 40, Rank.seen, 0, wake) as Item
        map.close()
        expect(table.used).toBe(40)
        expect(table.settle(item, vi.fn())).toBe(false)
        expect(table.used).toBe(0)
        expect(table.reserve(map, 1, Rank.seen, 0, wake)).toBe("full")
    })
})
describe("falta de memória", () => {
    it("solta o que ninguém vê antes de mexer na qualidade", () => {
        const map = table.scope(Rank.seen),
            seen = hold(map, 30),
            ahead = hold(map, 30, Rank.ahead)
        const others = vi.fn()
        table.onStrain(others)
        table.strain("context")
        expect([seen.close, ahead.close, others].map((f) => f.mock.calls.length)).toEqual([0, 1, 1])
        expect(table.budget.level()).toBe(0)
        table.budget.reset()
    })
    it("ao encolher, a Preparação cede e a cena da mesa fica", () => {
        const map = table.scope(Rank.seen),
            preparation = table.scope(Rank.preparation),
            seen = hold(map, 45),
            other = hold(preparation, 45)
        table.strain("context")
        expect([seen.close, other.close].map((f) => f.mock.calls.length)).toEqual([0, 1])
        expect([table.budget.level(), table.used]).toEqual([1, 45])
        table.budget.reset()
    })
})
describe("contagem", () => {
    it("a troca conta uma vez, só ao ficar utilizável", () => {
        const { usage } = table
        usage.enter("a", 1000)
        usage.usable()
        expect(usage.snapshot()).toMatchObject({ started: 0, completed: 0 })
        usage.enter("b", 1000)
        expect(usage.snapshot()).toMatchObject({ started: 1, completed: 0 })
        for (let i = 0; i < 3; i++) usage.usable()
        usage.enter("b", 1000)
        expect(usage.snapshot()).toMatchObject({ started: 1, completed: 1 })
        expect(usage.snapshot().scenes.small.direct.completed).toBe(2)
    })
    it("uma troca abandonada não vira concluída na seguinte", () => {
        const { usage } = table
        usage.enter("a", 1)
        usage.usable()
        usage.enter("b", 1)
        usage.enter("c", 1)
        usage.usable()
        usage.enter("d", 1)
        usage.usable()
        usage.usable()
        expect(usage.snapshot()).toMatchObject({ started: 3, completed: 2 })
    })
    it("guarda o que sobrou na saída, depois de tudo terminar", () => {
        table.enter()
        const map = table.scope(Rank.seen),
            item = table.reserve(map, 40, Rank.seen, 0, wake) as Item
        table.leave()
        map.close()
        expect(table.usage.snapshot().afterExit).toBeNull()
        table.settle(item)
        expect(table.usage.snapshot().afterExit).toBe(0)
    })
    it("zerar mantém o que está em uso", () => {
        hold(table.scope(Rank.seen), 30)
        table.usage.cancelled()
        table.usage.clear()
        expect(table.usage.snapshot()).toMatchObject({ active: 30, peak: 30, cancelled: 0 })
    })
})
