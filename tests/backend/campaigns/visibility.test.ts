import { expect, it, vi } from "vitest"
import { newShape } from "@/features/campaigns/drawings/geometry"
import type { Shape } from "@/features/campaigns/drawings/schema"
import { perception, perceive } from "@/features/campaigns/vision/perception"
import { revealer, visibleShape } from "@/features/campaigns/vision/visibility"
import { grid, scenes } from "./light-scenes"

const line = (from: number, to: number, y = 100) => newShape("line", [{ x: from, y }, { x: to, y }])!
const shapes: Shape[] = [
    line(90, 110),
    line(90, 390),
    line(180, 220),
    line(380, 395),
    { ...line(190, 210), rotation: 40 },
    newShape("circle", [{ x: 200, y: 100 }, { x: 220, y: 100 }])!,
    { ...newShape("rect", [{ x: 80, y: 80 }, { x: 120, y: 120 }])!, fill: true },
    newShape("text", [{ x: 100, y: 100 }]) ?? line(100, 101),
]
const settle = (own: ReturnType<typeof revealer>, shape: Shape) => {
    let shown: boolean
    do {
        own.begin()
        shown = own.shows(shape)
    } while (own.pending())
    return shown
}

it.each(scenes)("o navegador mostra exatamente os desenhos que a sala entrega: $name", ({ items, walls, ambient }) => {
    const view = perception(items, walls, grid, ambient, "j"),
        own = revealer(grid, () => "a", view.sees)
    for (const [i, shape] of shapes.entries()) expect(settle(own, shape), String(i)).toBe(visibleShape({ path: view.path, grid }, shape))
})
it.each(scenes)("ver um ponto é o mesmo que ele ter cor: $name", ({ items, walls, ambient }) => {
    const view = perception(items, walls, grid, ambient, "j")
    for (let x = 0; x < 400; x += 7) for (let y = 0; y < 200; y += 7) expect(view.sees({ x, y }), `${x},${y}`).toBe(!!view.sample({ x, y }))
    expect(perceive(view, "gm", true).sees({ x: -1, y: -1 })).toBe(true)
})
it("a conferência longa atravessa quadros sem mudar a resposta anterior, e o que mudou longe não a refaz", () => {
    let clock = 0
    vi.spyOn(performance, "now").mockImplementation(() => (clock += 1))
    const sees = vi.fn((p: { x: number }) => p.x < 250.3 || p.x > 250.7),
        keys = { now: "a" },
        own = revealer(grid, () => keys.now, sees),
        long = line(0, 390)
    own.begin()
    // O furo é estreito demais para o olhar esparso.
    expect([own.shows(long), own.pending()]).toEqual([true, true])
    expect(settle(own, long)).toBe(false)
    sees.mockClear()
    own.begin()
    expect([own.shows(long), own.pending(), sees.mock.calls.length]).toEqual([false, false, 0])
    keys.now = ""
    expect(own.shows(long)).toBe(false)
    vi.restoreAllMocks()
})
