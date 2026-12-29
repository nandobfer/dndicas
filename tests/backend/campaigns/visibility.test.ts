import { expect, it, vi } from "vitest"
import { newShape } from "@/features/campaigns/drawings/geometry"
import type { Shape } from "@/features/campaigns/drawings/schema"
import type { Rect } from "@/features/campaigns/vision/light-channels"
import { perception, perceive, type Source } from "@/features/campaigns/vision/perception"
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
                if (!drain(view.covers([x, y, w, h])!)) continue
                for (let i = 0; i <= w; i++) for (let j = 0; j <= h; j++) expect(view.sees({ x: x + i, y: y + j }), `${x},${y} ${w}x${h} +${i},${j}`).toBe(true)
            }
})
it("um traço longo em área livre aparece no primeiro quadro, e uma parede fina no caminho tira a aprovação", () => {
    const { items, ambient } = scenes[0],
        eye = { ...items[0], responsible: "j", rotation: 0, position: { x: 100, y: 100 }, sight: { ...normal, range: 200, dark: 200 } },
        free = perception([eye], [], grid, ambient, "j"),
        wall = perception([eye], [{ a: { x: 200, y: 99.9 }, b: { x: 200, y: 100.1 } }], grid, ambient, "j")
    expect([drain(free.covers([90, 98, 300, 4])!), drain(wall.covers([90, 98, 300, 4])!)]).toEqual([true, false])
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
/** Conferência com o relógio do trabalho feito: um passo ou um ponto custa `cost` ms. */
function drag(walls: Segment[], cost = 0.002, lamps: Source[] = [], dark = 1000, angle = normal.angle) {
    let clock = 0,
        frame = 0,
        view: ReturnType<typeof perception>
    vi.spyOn(performance, "now").mockImplementation(() => clock)
    const { items, ambient } = scenes[0],
        own = revealer(
            grid,
            () => String(frame),
            (p) => ((clock += cost), view.sees(p)),
            (rect) => {
                const steps = view.covers(rect)
                return (
                    steps &&
                    (function* () {
                        for (let step = steps.next(); ; step = steps.next()) {
                            clock += cost
                            if (step.done) return step.value
                            yield
                        }
                    })()
                )
            },
        )
    return {
        to(x: number, y = 100) {
            frame++
            view = perception([{ ...items[0], responsible: "j", rotation: 0, position: { x, y }, sight: { ...normal, range: 1000, dark, angle } }, ...lamps], walls, grid, ambient, "j")
            own.begin()
            clock = 0
        },
        /** Tudo parado até acabar. */
        rest(shapes: Shape[]) {
            do {
                own.begin()
                own.gather(shapes)
                shapes.forEach((shape) => own.shows(shape))
            } while (own.pending())
        },
        /** Como a mesa: a lista do quadro vem antes das consultas. */
        paint: (shapes: Shape[]) => (own.gather(shapes), shapes.map((shape) => own.shows(shape))),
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
    // Parada, a mesa não consulta nada: o primeiro quadro do arraste é o primeiro de todos.
    for (let x = 105; x < 300; x += 15) {
        table.to(x, y)
        const shown = table.paint([...many, hidden])
        expect(shown.slice(0, -1).filter((visible) => !visible).length, String(x)).toBe(0)
        if (walls.length) expect(shown.at(-1)).toBe(false)
        expect(table.spent(), String(x)).toBeLessThan(1.6)
    }
    vi.restoreAllMocks()
})
it.each([
    ["conjuntos iguais", 30, 30],
    ["conjuntos desiguais", 10, 90],
])("paredes que só a área do grupo alcança não escondem os traços de caminho livre: %s", (_, first, second) => {
    // Diagonais que passam rente ao canto vazio entre os dois conjuntos, sem entrar nele: só examinando uma a uma se sabe.
    const bottom = 298 + second * 0.3,
        strip = Array.from({ length: 1000 }, (_, i) => ({ a: { x: 80, y: bottom - 10 + i * 0.001 }, b: { x: 120, y: bottom + 30 + i * 0.001 } })),
        table = drag(strip, 0.006),
        cluster = (count: number, at: number) => Array.from({ length: count }, (_, i) => line(at + (i % 10) * 3, at + 2 + (i % 10) * 3, at + Math.floor(i / 10) * 3)),
        all = [...cluster(first, 100), ...cluster(second, 300)]
    for (let x = 190; x < 215; x += 5) {
        table.to(x, 200)
        expect(table.paint(all), String(x)).not.toContain(false)
        expect(table.spent(), String(x)).toBeLessThan(1.8)
    }
    vi.restoreAllMocks()
})
it.each([
    ["muitos grupos sem resposta", 0, ([, , width]: Rect) => width > 5],
    ["traços sem resposta no começo da lista", 6, ([, , , height]: Rect) => height > 200],
])("provas caras não tiram a vez dos traços de caminho livre, nem liberam o encoberto: %s", (_, first, endless) => {
    let clock = 0,
        frame = 0
    vi.spyOn(performance, "now").mockImplementation(() => clock)
    const own = revealer(
            grid,
            () => String(frame),
            (p) => ((clock += 0.002), p.y < 380),
            function* (rect) {
                do {
                    clock += 0.002
                    yield
                } while (endless(rect))
                return rect[1] < 380
            },
        ),
        costly = Array.from({ length: first }, (_, i) => newShape("line", [{ x: 390 + i, y: 10 }, { x: 390 + i, y: 390 }])!),
        free = Array.from({ length: 80 }, (_, i) => line(10 + (i % 10) * 30, 12 + (i % 10) * 30, 20 + Math.floor(i / 10) * 20)),
        all = [...costly, ...free, line(200, 202, 385)]
    for (frame = 1; frame < 5; frame++) {
        clock = 0
        own.begin()
        own.gather(all)
        expect(all.map(own.shows).slice(first)).toEqual([...free.map(() => true), false])
    }
    vi.restoreAllMocks()
})
const lamp = (x: number, y: number, radius: number): Source => ({
    ...scenes[0].items[0],
    responsible: null,
    position: { x, y },
    light: { enabled: true, bright: radius / (grid.size / grid.distance), dim: 0, angle: 360, direction: 0, intensity: 1, color: "#ffffff" },
})
it.each([
    ["longe deles", 0.012, Array.from({ length: 32 }, (_, i) => lamp(20 + i * 10, 380, 20)), []],
    // Alcançam os traços, mas cada uma atrás da sua parede.
    ["barradas por paredes", 0.0005, Array.from({ length: 32 }, (_, i) => lamp(20 + i * 10, 330, 600)), Array.from({ length: 32 }, (_, i) => ({ a: { x: 15 + i * 10, y: 325 }, b: { x: 25 + i * 10, y: 325 } }))],
    // A parede em pedaços divide o índice: cada luz barrada gasta mais de um passo, e a prova do grupo só acaba depois de todas.
    ["barradas por uma parede em pedaços", 0.008, Array.from({ length: 8 }, (_, i) => lamp(230 + i, 330, 600)), Array.from({ length: 13 }, (_, i) => ({ a: { x: i * 30, y: 300 }, b: { x: (i + 1) * 30, y: 300 } }))],
    // Quase todo o tempo dos grupos numa prova só.
    ["barradas por uma parede em pedaços, no limite do tempo", 0.012, Array.from({ length: 8 }, (_, i) => lamp(230 + i, 330, 600)), Array.from({ length: 13 }, (_, i) => ({ a: { x: i * 30, y: 300 }, b: { x: (i + 1) * 30, y: 300 } }))],
])("luzes que não iluminam os traços, antes da que ilumina todos, não os escondem no arraste: %s", (_, cost, idle, walls) => {
    const table = drag(walls, cost, [...idle, lamp(200, 150, 900)], 0),
        many = Array.from({ length: 100 }, (_, i) => line(100 + (i % 10) * 15, 108 + (i % 10) * 15, 40 + Math.floor(i / 10) * 10))
    for (let x = 150; x < 200; x += 10) {
        table.to(x)
        expect(table.paint(many), String(x)).not.toContain(false)
        expect(table.spent(), String(x)).toBeLessThan(1.8)
    }
    vi.restoreAllMocks()
})
it("o traço à vista some no quadro em que nenhum observador o alcança mais", () => {
    let key = "a"
    const own = revealer(grid, () => key, () => true),
        shape = line(100, 110, 100)
    own.begin()
    expect(own.shows(shape)).toBe(true)
    key = ""
    own.begin()
    expect(own.shows(shape)).toBe(false)
})
it.each([
    ["só o cone", 0.001, []],
    ["só o cone, com passos caros", 0.002, []],
    // Quem vê em volta, mesmo longe dali, mantém a aprovação de uma vez: ela é tentada em cada traço.
    ["com outro personagem que vê em volta", 0.001, [{ ...scenes[0].items[0], responsible: "j", position: { x: 20, y: 380 }, sight: { ...normal, range: 5, dark: 5, angle: 360 } }]],
])("a parte barata de muitos traços encobertos não gasta o tempo dos pontos: %s", (_, cost, others) => {
    const table = drag([], cost, others, 1000, 270),
        ahead = Array.from({ length: 10 }, (_, i) => line(220, 228, 60 + i * 8)),
        behind = Array.from({ length: 490 }, (_, i) => line(110 + (i % 10), 118 + (i % 10), 95 + Math.floor(i / 10) * 0.2))
    for (let x = 150; x <= 190; x += 5) {
        table.to(x)
        expect(table.paint([...ahead, ...behind]), String(x)).toEqual([...ahead.map(() => true), ...behind.map(() => false)])
        expect(table.spent(), String(x)).toBeLessThan(1.6)
    }
    vi.restoreAllMocks()
})
it("a aprovação de uma vez só é dispensada quando todos os observadores têm cone de mais de meia volta", () => {
    const { items, ambient } = scenes[0],
        eye = (angle: number): Source => ({ ...items[0], responsible: "j", rotation: 0, position: { x: 100, y: 100 }, sight: { ...normal, range: 1000, dark: 1000, angle } }),
        proof = (...angles: number[]) => perception(angles.map(eye), [], grid, ambient, "j").covers([200, 98, 20, 4])
    expect(proof(270, 270)).toBeUndefined()
    for (const angles of [[270, 360], [270, 180], [360]]) expect(drain(proof(...angles)!), angles.join()).toBe(true)
})
it("num cone de mais de meia volta, sem aprovação de uma vez, os traços à vista não somem no arraste", () => {
    const table = drag([], 0.001, [], 1000, 270),
        many = Array.from({ length: 18 }, (_, i) => line(220, 228, 30 + i * 8)),
        behind = line(20, 28, 100)
    for (let x = 150; x <= 190; x += 5) {
        table.to(x)
        expect(table.paint([...many, behind]), String(x)).toEqual([...many.map(() => true), false])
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
