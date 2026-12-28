/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, renderHook } from "@testing-library/react"
import { createElement, type ReactNode } from "react"
import { advance, checkRows, emptyQueue, position, PRESENTATION_LIMIT_MS, QUIET_MS, release, type CheckQueue } from "@/features/campaigns/checks/queue"
import type { CheckTargetView, CheckView } from "@/features/campaigns/checks/schema"
import { requestAbility, requestFormula, requestTitle } from "@/features/campaigns/checks/presentation"
import { DiceContext, type TableDice } from "@/features/campaigns/hooks/useCampaignDice"
import type { TableChecks } from "@/features/campaigns/hooks/useCampaignChecks"
import { useCheckQueue } from "@/features/campaigns/hooks/useCheckQueue"
import type { Campaign } from "@/features/campaigns/types"

const toast = vi.hoisted(() => ({ info: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

const rolled = (id: string) => ({ result: { rollId: `r-${id}` } }) as CheckTargetView["result"]
const target = (operation: string, extra: Partial<CheckTargetView> = {}): CheckTargetView => ({ operation, memberId: "lia", name: "Aria", status: "pending", ...extra })
const check = (id: string, minute: number, extra: Partial<CheckView> = {}): CheckView => ({
    id,
    revision: 1,
    createdAt: `2026-01-01T00:0${minute}:00.000Z`,
    kind: "skill",
    choice: "Percepção",
    mode: "normal",
    modifierParts: [],
    visibility: "public",
    targets: [target(id)],
    ...extra,
})
const first = check("a", 1),
    initiative = check("b", 2, { kind: "initiative", choice: "" }),
    third = check("c", 3)
const done = (c: CheckView, result = rolled(c.id)): CheckView => ({ ...c, revision: 2, targets: c.targets.map((t) => ({ ...t, status: "done", result })) })
const cancelled = (c: CheckView): CheckView => ({ ...c, revision: 2, targets: c.targets.map((t) => ({ ...t, status: "cancelled" })) })
const step = (queue: CheckQueue, ...items: CheckView[]) => advance(queue, checkRows(items))
const label = (queue: CheckQueue, ...items: CheckView[]) => {
    const { index, total } = position(queue, checkRows(items))
    return `${index} de ${total}`
}

describe("regras da fila", () => {
    it("teste, iniciativa e outro teste saem do mais antigo ao mais novo, com a contagem da sequência", () => {
        let queue = step(emptyQueue, third, initiative, first)
        expect(queue.current).toBe("a")
        expect(label(queue, third, initiative, first)).toBe("1 de 3")
        for (const [items, operation, next, count] of [
            [[done(first), initiative, third], "a", "b", "2 de 3"],
            [[done(first), done(initiative), third], "b", "c", "3 de 3"],
        ] as const) {
            queue = step(queue, ...items)
            expect(queue).toMatchObject({ presenting: { operation, roll: `r-${operation}` } })
            expect(queue.current).toBeUndefined()
            queue = step(release(queue, operation), ...items)
            expect(queue.current).toBe(next)
            expect(label(queue, ...items)).toBe(count)
        }
        const all = [done(first), done(initiative), done(third)]
        queue = step(release(step(queue, ...all), "c"), ...all)
        expect(queue).toMatchObject({ answered: 0 })
        expect(queue.current).toBeUndefined()
    })
    it("um pedido novo não interrompe o atual, mesmo com data anterior", () => {
        const queue = step(emptyQueue, initiative)
        expect(step(queue, first, initiative).current).toBe("b")
        expect(label(queue, first, initiative)).toBe("1 de 2")
    })
    it("sem mudança, devolve a mesma fila", () => {
        const rows = checkRows([first]),
            queue = advance(emptyQueue, rows)
        expect(advance(queue, rows)).toBe(queue)
        expect(advance(emptyQueue, [])).toBe(emptyQueue)
    })
    it("cancelar o atual mostra o próximo; cancelar um futuro só o tira da conta", () => {
        const queue = step(emptyQueue, first, initiative, third)
        const next = step(queue, cancelled(first), initiative, third)
        expect(next).toMatchObject({ current: "b", answered: 0, dropped: { target: { operation: "a" } } })
        expect(label(next, cancelled(first), initiative, third)).toBe("1 de 2")
        const same = step(queue, first, cancelled(initiative), third)
        expect(same.current).toBe("a")
        expect(same.dropped).toBeUndefined()
        expect(label(same, first, cancelled(initiative), third)).toBe("1 de 2")
    })
    it("o pedido que some da lista também libera a fila", () => {
        expect(step(step(emptyQueue, first)).current).toBeUndefined()
        expect(step(step(emptyQueue, first), third).current).toBe("c")
    })
    it("dois personagens no mesmo pedido são dois itens, na ordem dos alvos", () => {
        const pair = { ...first, targets: [target("x"), target("w", { name: "Bruno" })] }
        const queue = step(emptyQueue, pair)
        expect(queue.current).toBe("x")
        expect(label(queue, pair)).toBe("1 de 2")
        const half = { ...pair, targets: [target("x", { status: "done" }), pair.targets[1]] }
        expect(step(release(step(queue, half), "x"), half).current).toBe("w")
    })
})

it("título, atributo e fórmula do pedido, sem inventar o que falta", () => {
    expect([requestTitle(first), requestAbility(first)]).toEqual(["Teste de Percepção", "Sabedoria"])
    expect([requestTitle(initiative), requestAbility(initiative)]).toEqual(["Iniciativa", "Destreza"])
    const save = { kind: "save", choice: "dexterity" } as const
    expect([requestTitle(save), requestAbility(save)]).toEqual(["Salvaguarda de Destreza", undefined])
    expect(requestTitle({ kind: "ability", choice: "strength" })).toBe("Teste de Força")
    const parts = (...values: number[]) => values.map((value) => ({ label: "x", value }))
    expect(requestFormula({ parts: parts(3, 2) })).toBe("1d20 + 5")
    expect(requestFormula({ parts: parts(1, -3) })).toBe("1d20 − 2")
    expect(requestFormula({ parts: parts(2, -2) })).toBe("1d20")
    expect(requestFormula({})).toBe("1d20")
})

describe("avanço depois da rolagem", () => {
    let items: CheckView[], shown: string[], late: string[]
    const present = vi.fn()
    const campaign = { id: "c", me: { id: "lia", role: "player" } } as Campaign
    const mount = () => {
        const wrapper = ({ children }: { children: ReactNode }) =>
            createElement(DiceContext.Provider, { value: { shown: shown.map((rollId) => ({ result: { rollId } })), awaited: (id: string) => late.includes(id), present } as unknown as TableDice }, children)
        return renderHook(() => useCheckQueue(campaign, { items, live: true, loaded: true } as TableChecks), { wrapper })
    }
    const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
    beforeEach(() => {
        vi.useFakeTimers()
        vi.clearAllMocks()
        items = [first, initiative]
        shown = []
        late = []
    })
    afterEach(() => {
        cleanup()
        vi.useRealTimers()
    })
    it("espera o cartão da rolagem sair da mesa, por mais que ele demore", async () => {
        const { result, rerender } = mount()
        expect(result.current.current?.target.operation).toBe("a")
        shown = ["r-a"]
        items = [done(first), initiative]
        rerender()
        expect(result.current.current).toBeUndefined()
        await wait(PRESENTATION_LIMIT_MS - 1)
        expect(result.current.current).toBeUndefined()
        shown = []
        rerender()
        await wait(0)
        expect(result.current).toMatchObject({ index: 2, total: 2, current: { target: { operation: "b" } } })
    })
    it("o cartão que chega depois da confirmação ainda segura o próximo", async () => {
        const { result, rerender } = mount()
        items = [done(first), initiative]
        rerender()
        await wait(QUIET_MS - 1)
        shown = ["r-a"]
        rerender()
        await wait(QUIET_MS * 2)
        expect(result.current.current).toBeUndefined()
        shown = []
        rerender()
        await wait(0)
        expect(result.current.current?.target.operation).toBe("b")
    })
    it("o cartão previsto segura o próximo além da pausa curta, e o prazo dele só começa quando chega", async () => {
        const { result, rerender } = mount()
        late = ["r-a"]
        items = [done(first), initiative]
        rerender()
        await wait(PRESENTATION_LIMIT_MS - 1)
        expect(result.current.current).toBeUndefined()
        late = []
        shown = ["r-a"]
        rerender()
        await wait(PRESENTATION_LIMIT_MS - 1)
        expect(result.current.current).toBeUndefined()
        shown = []
        rerender()
        await wait(0)
        expect(result.current.current?.target.operation).toBe("b")
    })
    it("se o evento dos dados nunca chega e não há palco para o resultado, a fila segue no limite", async () => {
        const { result, rerender } = mount()
        late = ["r-a"]
        items = [done(first), initiative]
        rerender()
        await wait(PRESENTATION_LIMIT_MS)
        expect(result.current.current?.target.operation).toBe("b")
    })
    it("em segredo, sem resultado nem cartão, segue após a pausa curta", async () => {
        const { result, rerender } = mount()
        items = [{ ...done(first, undefined), visibility: "secret", targets: [target("a", { status: "done" })] }, initiative]
        rerender()
        await wait(QUIET_MS - 1)
        expect(result.current.current).toBeUndefined()
        await wait(1)
        expect(result.current.current?.target.operation).toBe("b")
        expect(result.current.outcomes[0].target).not.toHaveProperty("result")
    })
    it("um cartão preso na mesa não segura a fila além do limite", async () => {
        const { result, rerender } = mount()
        shown = ["r-a"]
        items = [done(first), initiative]
        rerender()
        await wait(PRESENTATION_LIMIT_MS)
        expect(result.current.current?.target.operation).toBe("b")
    })
    it("o mestre nunca entra na fila, e só o cancelamento do pedido em exibição avisa", () => {
        const { result, rerender } = mount()
        items = [first, cancelled(initiative)]
        rerender()
        expect(toast.info).not.toHaveBeenCalled()
        items = [cancelled(first), cancelled(initiative)]
        rerender()
        expect(result.current.current).toBeUndefined()
        expect(toast.info).toHaveBeenCalledExactlyOnceWith("O mestre cancelou o pedido.")
        cleanup()
        items = [first]
        const owner = renderHook(() => useCheckQueue({ ...campaign, me: { ...campaign.me, role: "owner" } } as Campaign, { items } as TableChecks))
        expect(owner.result.current.current).toBeUndefined()
    })
})
