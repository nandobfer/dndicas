import { expect, it } from "vitest"
import { rasterShape } from "@/features/campaigns/exploration/geometry"
import { contains } from "@/features/campaigns/exploration/mask"
it("marca uma faixa de um pixel atravessando a borda de um fragmento", () => {
    const m = rasterShape(
        {
            kind: "rect",
            points: [
                { x: 257, y: 2 },
                { x: 255, y: 1 },
            ],
        },
        257,
        2,
    )
    expect(m.size).toBe(2)
    expect(contains(m.get("0:0")!, 511)).toBe(true)
    expect(contains(m.get("256:0")!, 256)).toBe(true)
    expect(contains(m.get("256:0")!, 257)).toBe(false)
})
it("pincel liga amostras distantes e respeita as bordas do mapa", () => {
    const m = rasterShape(
        {
            kind: "brush",
            points: [
                { x: 0, y: 0 },
                { x: 512, y: 512 },
            ],
            radius: 3,
        },
        512,
        512,
    )
    expect(contains(m.get("0:0")!, 257 * 200)).toBe(true)
    expect(contains(m.get("0:0")!, 250)).toBe(false)
    expect(m.has("512:512")).toBe(false)
})
it("não preenche o retângulo envolvente do polígono", () => {
    const tile = rasterShape(
        {
            kind: "polygon",
            points: [
                { x: 0, y: 0 },
                { x: 100, y: 0 },
                { x: 0, y: 100 },
            ],
        },
        256,
        256,
    ).get("0:0")!
    expect(contains(tile, 257)).toBe(true)
    expect(contains(tile, 257 * 70)).toBe(false)
})
