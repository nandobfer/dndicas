import { it, expect } from "vitest"
import { arrange, clampCard } from "@/features/campaigns/call/layout"
const prefs = { positions: { a: { x: 9999, y: -1 } }, small: {}, hidden: false, volume: {}, order: ["b", "c", "b"] }
it("preserva ordem sem duplicar ausentes e limita posição restaurada", () => {
    const cards = arrange(["a", "b"], prefs, 900, 500)
    expect(cards.map((c) => c.id)).toEqual(["b", "a"])
    expect(cards[1]).toMatchObject({ x: 716, y: 0 })
    expect(clampCard({ x: -50, y: 888 }, 160, 100, 164, 38)).toEqual({ x: 0, y: 62 })
})
it("compacta em área pequena e com excesso de participantes", () => {
    expect(arrange(["a"], prefs, 140, 200)[0]).toMatchObject({ small: true, width: 140 })
    expect(
        arrange(
            Array.from({ length: 10 }, (_, i) => String(i)),
            prefs,
            1000,
            420,
        ).every((c) => c.small),
    ).toBe(true)
})
