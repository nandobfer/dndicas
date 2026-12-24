import { describe, expect, it } from "vitest"
import { give, isEmpty, linesOf, noCoins, remainingOf, splitCoins, take, takeCoins, type Holding } from "@/features/campaigns/rewards/rules"
import { prepContentSchema } from "@/features/campaigns/session-prep/schema"

const coins = (over: Partial<ReturnType<typeof noCoins>>) => ({ ...noCoins(), ...over })
const item = "11111111-1111-4111-8111-111111111111"
const held = (characterId: string, count: number, over: Partial<Holding> = {}): Holding => ({ characterId, name: characterId, count, coins: null, rowId: null, ...over })

describe("moedas", () => {
    it("divide por igual e mostra a sobra, sem trocar uma moeda por outra", () => {
        expect(splitCoins(coins({ gp: 10, sp: 2 }), 3)).toEqual({ share: coins({ gp: 3 }), rest: coins({ gp: 1, sp: 2 }) })
        expect(splitCoins(coins({ gp: 10 }), 0)).toEqual({ share: noCoins(), rest: coins({ gp: 10 }) })
    })
    it("não deixa saldo negativo", () => {
        expect(takeCoins(coins({ gp: 5 }), coins({ gp: 5 }))).toEqual(noCoins())
        expect(takeCoins(coins({ gp: 5, pp: 9 }), coins({ gp: 6 }))).toBeNull()
    })
})

describe("posse", () => {
    it("soma ao que a pessoa já tinha e tira só o que ela tem", () => {
        const two = give([held("ana", 1, { rowId: "x" })], { characterId: "ana", name: "Ana", rowId: null }, { count: 1, coins: null })
        expect(two).toEqual([held("ana", 2, { name: "Ana", rowId: "x" })])
        expect(take(two, "ana", { count: 3, coins: null })).toBeNull()
        expect(take(two, "bruno", { count: 1, coins: null })).toBeNull()
        expect(take(two, "ana", { count: 2, coins: null })).toEqual([])
    })
    it("um roteiro que diminuiu depois da entrega não fica devendo nem toma de volta", () => {
        expect(isEmpty(remainingOf({ count: 1, coins: null }, [held("ana", 3)]))).toBe(true)
        expect(remainingOf({ count: 0, coins: coins({ gp: 10 }) }, [held("ana", 0, { coins: coins({ gp: 4 }) })]).coins).toEqual(coins({ gp: 6 }))
    })
})

describe("o trecho do roteiro", () => {
    it("os de antes, sem tipo nem moedas, continuam válidos e contam como tesouro", () => {
        const old = prepContentSchema.parse({ kind: "reward", title: "O baú", text: "", items: [{ id: item, name: "Adaga", ref: null, count: 2 }] })
        if (old.kind !== "reward") throw new Error("tipo")
        expect(linesOf(old)).toEqual([{ id: item, name: "Adaga", type: "treasure", ref: null, count: 2, coins: null }])
    })
    it("documento é revelado, e não entregue; as moedas são a última linha", () => {
        expect(linesOf({ kind: "reward", title: "", text: "", items: [{ id: item, name: "Carta", ref: null, count: 1, type: "document" }], coins: coins({ gp: 3 }) }).map((line) => line.id)).toEqual(["coins"])
    })
})
