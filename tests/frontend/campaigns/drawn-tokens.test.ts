import { expect, it, vi } from "vitest"
import { DrawnTokens } from "@/features/campaigns/tokens/reconciliation"
import { newToken, type View } from "@/features/campaigns/tokens/schema"

const token = (id: string, x: number, patch: Partial<View> = {}): View => ({
    ...newToken({ kind: "pseudo", name: id }, id, 1, { x, y: 35 }, 1), color: "#fff", canMove: true, canFrame: false, ...patch,
})
const frame = (id: string, x: number, patch = {}) => ({ member: "m", items: [{ id, revision: 1, position: { x, y: 35 } }], ...patch }) as never
const xs = (list: readonly View[]) => Object.fromEntries(list.map((t) => [t.id, t.position.x]))

it("mover um token na cena cheia não percorre nem refaz a lista", () => {
    const items = Array.from({ length: 300 }, (_, i) => token(`t${i}`, i)),
        drawn = new DrawnTokens(),
        first = drawn.compose(items, [], []),
        before = [...first],
        reads = vi.fn()
    // Qualquer passagem pela lista do quadro ou pela desenhada seria vista aqui.
    items[Symbol.iterator] = items.map = items.filter = items.flatMap = items.forEach = reads as never
    for (let x = 1; x <= 50; x++) expect(drawn.compose(items, [], [token("t7", x)])).toBe(first)
    for (let x = 1; x <= 50; x++) expect(drawn.compose(items, [frame("t9", x)], [])).toBe(first)
    expect(reads).not.toHaveBeenCalled()
    expect(first.filter((t, i) => t !== before[i]).map((t) => [t.id, t.position.x])).toEqual([["t9", 50]])
    drawn.compose(items, [], [])
    expect(first.every((t, i) => t === before[i])).toBe(true)
})
it("quem some no arraste sai da lista e volta no fim; o que a própria pessoa arrasta fica", () => {
    const items = [token("a", 0), token("b", 10)],
        drawn = new DrawnTokens(),
        moving = [frame("a", 5, { gone: ["b"] })]
    expect(xs(drawn.compose(items, moving, []))).toEqual({ a: 5 })
    expect(xs(drawn.compose(items, moving, [token("b", 20)]))).toEqual({ a: 5, b: 20 })
    expect(xs(drawn.compose(items, [], []))).toEqual({ a: 0, b: 10 })
    expect(xs(drawn.compose(items, [], [token("preview", 99)]))).toEqual({ a: 0, b: 10, preview: 99 })
})
it("o revelado segue quem o conduz, e o grupo só vale com dois à vista", () => {
    const items = [token("a", 0, { groupId: "g" })],
        drawn = new DrawnTokens(),
        led = { ...token("b", 10, { groupId: "g" }), lead: { id: "a", offset: { x: 10, y: 0 } } },
        glimpse = { items: [led], drawings: [] } as never
    drawn.compose(items, [], [])
    expect(drawn.mates(items[0])).toEqual([])
    expect(xs(drawn.compose(items, [], [token("a", 50, { groupId: "g" })], glimpse))).toEqual({ a: 50, b: 60 })
    expect(drawn.mates(items[0]).map((t) => t.position.x)).toEqual([50, 60])
})
