import { expect, it, vi } from "vitest"
import { newShape } from "@/features/campaigns/drawings/geometry"
import type { Shape } from "@/features/campaigns/drawings/schema"
import { perception, perceive } from "@/features/campaigns/vision/perception"
import { revealer, visibleShape } from "@/features/campaigns/vision/visibility"
import { normal } from "@/features/campaigns/vision/schema"
import type { Segment } from "@/features/vtt-engine/contracts"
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
const drain = (steps: Generator<undefined, boolean>) => {
    let step = steps.next()
    while (!step.done) step = steps.next()
    return step.value
}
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
        own = revealer(grid, () => "a", view.sees, view.covers)
    for (const [i, shape] of shapes.entries()) expect(settle(own, shape), String(i)).toBe(visibleShape({ path: view.path, grid }, shape))
})
it.each(scenes)("ver um ponto é o mesmo que ele ter cor: $name", ({ items, walls, ambient }) => {
    const view = perception(items, walls, grid, ambient, "j")
    for (let x = 0; x < 400; x += 7) for (let y = 0; y < 200; y += 7) expect(view.sees({ x, y }), `${x},${y}`).toBe(!!view.sample({ x, y }))
    expect(perceive(view, "gm", true).sees({ x: -1, y: -1 })).toBe(true)
})
it.each(scenes)("a aprovação de uma vez nunca contradiz a conferência ponto a ponto: $name", ({ items, walls, ambient }) => {
    const view = perception(items, walls, grid, ambient, "j")
    for (let x = 0; x < 400; x += 13)
        for (let y = 0; y < 200; y += 11)
            for (const [w, h] of [[2, 2], [30, 4], [25, 40]] as const) {
                if (!drain(view.covers([x, y, w, h]))) continue
                for (let i = 0; i <= w; i++) for (let j = 0; j <= h; j++) expect(view.sees({ x: x + i, y: y + j }), `${x},${y} ${w}x${h} +${i},${j}`).toBe(true)
            }
})
it("um traço longo em área livre aparece no primeiro quadro, e uma parede fina no caminho tira a aprovação", () => {
    const { items, ambient } = scenes[0],
        eye = { ...items[0], responsible: "j", rotation: 0, position: { x: 100, y: 100 }, sight: { ...normal, range: 200, dark: 200 } },
        free = perception([eye], [], grid, ambient, "j"),
        wall = perception([eye], [{ a: { x: 200, y: 99.9 }, b: { x: 200, y: 100.1 } }], grid, ambient, "j")
    expect([drain(free.covers([90, 98, 300, 4])), drain(wall.covers([90, 98, 300, 4]))]).toEqual([true, false])
    const own = revealer(grid, () => "a", free.sees, free.covers)
    own.begin()
    expect([own.shows(line(90, 390)), own.pending()]).toEqual([true, false])
})
it("a aprovação de uma vez divide o tempo do quadro entre os traços e continua de onde parou, com o traço oculto", () => {
    let clock = 0,
        work = 0
    vi.spyOn(performance, "now").mockImplementation(() => (clock += 1))
    const size = 200,
        keys = { now: "a" },
        sees = vi.fn(() => true),
        own = revealer(grid, () => keys.now, sees, function* () {
            for (let i = 0; i < size; i++, work++) yield
            return true
        }),
        many = Array.from({ length: 30 }, () => line(90, 390))
    const frame = () => {
        work = 0
        own.begin()
        return many.map((shape) => own.shows(shape))
    }
    // Trinta traços custam por quadro menos que a varredura de um só.
    for (let i = 0; i < 5; i++) {
        keys.now = `m${i}`
        expect(frame()).not.toContain(true)
        expect([own.pending(), work > 0, work < size / 4]).toEqual([true, true, true])
    }
    let total = 0
    do {
        frame()
        total += work
    } while (own.pending())
    expect(frame()).not.toContain(false)
    // Retomou em vez de recomeçar, e a aprovação dispensou os pontos.
    expect([total <= many.length * size, sees.mock.calls.length]).toEqual([true, 0])
    vi.restoreAllMocks()
})
/** Conferência com o relógio do trabalho feito: um passo ou um ponto custa 2 µs. */
function drag(walls: Segment[], range = 1000) {
    let clock = 0,
        frame = 0,
        view: ReturnType<typeof perception>
    vi.spyOn(performance, "now").mockImplementation(() => clock)
    const { items, ambient } = scenes[0],
        own = revealer(
            grid,
            () => String(frame),
            (p) => ((clock += 0.002), view.sees(p)),
            function* (rect) {
                const steps = view.covers(rect)
                for (let step = steps.next(); ; step = steps.next()) {
                    clock += 0.002
                    if (step.done) return step.value
                    yield
                }
            },
        )
    return {
        to(x: number, y = 100) {
            frame++
            view = perception([{ ...items[0], responsible: "j", rotation: 0, position: { x, y }, sight: { ...normal, range, dark: range } }], walls, grid, ambient, "j")
            own.begin()
            clock = 0
        },
        /** Tudo parado até acabar. */
        rest(shapes: Shape[]) {
            do {
                own.begin()
                shapes.forEach((shape) => own.shows(shape))
            } while (own.pending())
        },
        shows: (shape: Shape) => own.shows(shape),
        allowed: (shape: Shape) => visibleShape({ path: view.path, grid }, shape),
        spent: () => clock,
    }
}
// Mil paredes ao alcance e fora do caminho, e uma quina que só tapa o traço de baixo com o observador longe dela.
const far = Array.from({ length: 1000 }, (_, i) => ({ a: { x: (i % 100) * 6, y: 250 + Math.floor(i / 100) * 4 }, b: { x: (i % 100) * 6 + 3, y: 251 + Math.floor(i / 100) * 4 } })),
    corner = { a: { x: 200, y: 140 }, b: { x: 200, y: 200 } },
    path = [190, 185, 180, 175, 170, 150, 145, 140]
it.each([
    ["some no primeiro quadro em que fica encoberto", path, [true, true, true, true, true, false, false, false]],
    ["volta no primeiro quadro em que fica todo à vista", path.toReversed(), [false, false, false, true, true, true, true, true]],
])("no arraste, os traços em área livre aparecem em todo quadro, e o que cruza a quina %s", (_, xs, expected) => {
    const table = drag([...far, corner]),
        // Incertos e longos, no começo da lista: a área deles contém a quina, e nada os esconde.
        unsure = Array.from({ length: 4 }, () => newShape("pen", [{ x: 10, y: 60 }, { x: 390, y: 60 }, { x: 390, y: 145 }])!),
        free = Array.from({ length: 30 }, (_, i) => line(60, 390, 70 + i)),
        low = line(210, 230, 150)
    const shown = xs.map((x) => {
        table.to(x)
        unsure.forEach(table.shows)
        expect(free.map(table.shows), String(x)).not.toContain(false)
        const visible = table.shows(low)
        expect(visible, String(x)).toBe(table.allowed(low))
        expect(table.spent(), String(x)).toBeLessThan(1.6)
        return visible
    })
    expect(shown).toEqual(expected)
    vi.restoreAllMocks()
})
it.each([
    ["sem paredes", [], 100],
    // Rente à parede, qualquer passo muda o que ela tapa.
    ["rente a uma parede", [...far, { a: { x: 0, y: 249 }, b: { x: 400, y: 249 } }], 247],
])("com o máximo de desenhos que a sala aceita, nenhum some no arraste em área aberta: %s", (_, walls, y) => {
    const table = drag(walls),
        many = Array.from({ length: 500 }, (_, i) => line(10 + (i % 25) * 15, 18 + (i % 25) * 15, 20 + Math.floor(i / 25) * 10)),
        hidden = line(100, 110, 300)
    table.to(100, y)
    table.rest([...many, hidden])
    for (let x = 105; x < 300; x += 15) {
        table.to(x, y)
        expect(many.filter((shape) => !table.shows(shape)).length, String(x)).toBe(0)
        if (walls.length) expect(table.shows(hidden)).toBe(false)
        expect(table.spent(), String(x)).toBeLessThan(1.6)
    }
    vi.restoreAllMocks()
})
it("um grupo aprovado não leva junto quem a parede encobre, e desenhos novos e apagados seguem a regra", () => {
    const post = { a: { x: 200, y: 90 }, b: { x: 200, y: 110 } },
        table = drag([post]),
        short = Array.from({ length: 200 }, (_, i) => line(10 + (i % 20) * 19, 18 + (i % 20) * 19, 20 + Math.floor(i / 20) * 16)),
        // Começam à vista e entram na sombra: a área do grupo tem de ir até o fim deles.
        all = [...short, ...Array.from({ length: 24 }, (_, i) => line(150, 250, 60 + i * 3))]
    for (const [x, list] of [[50, all], [90, all], [130, all.slice(60)], [260, [...all.slice(60), ...all.slice(0, 20).map((shape) => ({ ...shape }))]], [320, all]] as const) {
        table.to(x)
        table.rest([...list])
        expect(list.map(table.shows), String(x)).toEqual(list.map(table.allowed))
        expect(list.map(table.shows), String(x)).toContain(false)
    }
    vi.restoreAllMocks()
})
it("esquecer solta a conferência parada no meio, que recomeça com a visão atual", () => {
    let clock = 0
    vi.spyOn(performance, "now").mockImplementation(() => (clock += 1))
    const covers = vi.fn(function* (): Generator<undefined, boolean> {
            for (let i = 0; i < 100; i++) yield
            return true
        }),
        own = revealer(grid, () => "a", () => true, covers),
        shape = line(90, 390)
    for (let i = 0; i < 2; i++) {
        own.begin()
        expect(own.shows(shape)).toBe(false)
    }
    expect(covers).toHaveBeenCalledTimes(1)
    own.clear()
    own.begin()
    expect([own.shows(shape), covers.mock.calls.length]).toEqual([false, 2])
    vi.restoreAllMocks()
})
it("a conferência longa atravessa quadros com o traço oculto, e o que mudou longe não a refaz", () => {
    let clock = 0,
        hole = true
    vi.spyOn(performance, "now").mockImplementation(() => (clock += 1))
    const sees = vi.fn((p: { x: number }) => !hole || p.x < 250.3 || p.x > 250.7),
        keys = { now: "a" },
        own = revealer(grid, () => keys.now, sees),
        long = line(0, 390)
    own.begin()
    // O furo é estreito demais para o olhar esparso.
    expect([own.shows(long), own.pending()]).toEqual([false, true])
    expect(settle(own, long)).toBe(false)
    // Aprovado sem o furo; com ele, nenhum quadro seguido de movimento reaproveita a aprovação.
    hole = false
    keys.now = "b"
    expect(settle(own, long)).toBe(true)
    hole = true
    for (let i = 0; i < 20; i++) {
        keys.now = `m${i}`
        own.begin()
        expect([own.shows(long), own.pending()]).toEqual([false, true])
    }
    expect(settle(own, long)).toBe(false)
    sees.mockClear()
    own.begin()
    expect([own.shows(long), own.pending(), sees.mock.calls.length]).toEqual([false, false, 0])
    keys.now = ""
    expect(own.shows(long)).toBe(false)
    vi.restoreAllMocks()
})
