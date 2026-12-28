import { describe, expect, it } from "vitest"
import { arrangeOrder, GAP, measurePanel, MIN_TILE, MIN_TOUCH_TILE, moveInOrder, movePanel, PADDING, placeCards, placePanel, resizePanel, SNAP, TILE, tileHeight, type Shape } from "@/features/campaigns/call/layout"
import { defaults, type Panel } from "@/features/campaigns/call/preferences"
import { resizeWindow, type WindowEdge } from "@/components/ui/glass-window-bounds"

const area = { width: 1000, height: 700 }
const shape = (big: number, small = 0, touch = false): Shape => ({ big, small, touch })
const free = (patch: Partial<Panel> = {}): Panel => ({ x: 300, y: 200, orientation: "vertical", collapsed: false, ...patch })
const show = (panel: Panel, of = shape(2), space = area) => placePanel(panel, measurePanel(of, panel, space), space)
/** O gesto como o painel o faz: o retângulo pedido pelo ponteiro vem de `resizeWindow`. */
function resize(panel: Panel, edge: WindowEdge, dx: number, dy: number, of = shape(2), space = area) {
    const frame = measurePanel(of, panel, space),
        rect = placePanel(panel, frame, space)
    const to = resizeWindow({ rect, edge, dx, dy, min: { width: 0, height: 0 }, area: { left: 0, top: 0, right: space.width, bottom: space.height } })
    const next = resizePanel(of, panel, { rect, tile: frame.tile }, to, edge, space)
    return { before: rect, next, after: show(next, of, space), frame: measurePanel(of, next, space) }
}

describe("posição", () => {
    it("sem preferências, é uma coluna encostada no alto à direita", () => {
        const rect = show(defaults.panel)
        expect(defaults.panel.orientation).toBe("vertical")
        expect(rect.x + rect.width).toBe(area.width)
        expect(rect.y).toBe(0)
        expect(rect.height).toBeGreaterThan(rect.width)
    })
    it.each([
        ["esquerda", { x: SNAP, y: 200 }, { dockX: "left", dockY: undefined }, { x: 0, y: 200 }],
        ["alto", { x: 300, y: SNAP }, { dockX: undefined, dockY: "top" }, { x: 300, y: 0 }],
        ["direita", { x: 800 - SNAP, y: 200 }, { dockX: "right", dockY: undefined }, { x: 800, y: 200 }],
        ["base", { x: 300, y: 500 - SNAP }, { dockX: undefined, dockY: "bottom" }, { x: 300, y: 500 }],
        ["canto", { x: 795, y: 490 }, { dockX: "right", dockY: "bottom" }, { x: 800, y: 500 }],
        ["livre", { x: SNAP + 1, y: 500 - SNAP - 1 }, { dockX: undefined, dockY: undefined }, { x: SNAP + 1, y: 500 - SNAP - 1 }],
    ])("encaixe: %s", (_, at, docks, place) => {
        const size = { width: 200, height: 200 },
            next = movePanel(free(), { ...at, ...size }, area)
        expect(next).toMatchObject({ ...docks, ...place })
        expect(placePanel(next, size, area)).toEqual({ ...place, ...size })
    })
    it("arrastar de novo solta da borda", () => {
        const size = { width: 200, height: 200 }
        expect(movePanel(defaults.panel, { x: 500, y: 300, ...size }, area)).toMatchObject({ dockX: undefined, dockY: undefined, x: 500, y: 300 })
    })
    it("a área menor ajusta só a exibição: com o espaço de volta, o painel volta ao lugar", () => {
        const panel = free({ x: 700, y: 400 }),
            tight = { width: 400, height: 320 },
            rect = show(panel, shape(2), tight)
        expect(rect.x + rect.width).toBeLessThanOrEqual(tight.width)
        expect(rect.y + rect.height).toBeLessThanOrEqual(tight.height)
        expect(show(panel)).toMatchObject({ x: 700, y: 400 })
    })
    it("a linha fica junto do lugar da coluna, sem sair da área", () => {
        for (const panel of [defaults.panel, free({ x: 780, y: 90 })]) {
            const column = show(panel, shape(3)),
                line = show({ ...panel, orientation: "horizontal" }, shape(3))
            expect(line.width).toBeGreaterThan(line.height)
            expect(line.y).toBe(column.y)
            expect(line.x + line.width).toBe(area.width)
        }
        expect(show(free({ orientation: "horizontal" }))).toMatchObject({ x: 300, y: 200 })
    })
})

describe("tamanho", () => {
    const edges: [WindowEdge, number, number][] = [
        ["e", 40, 0], ["w", -40, 0], ["s", 0, 40], ["n", 0, -40],
        ["se", 40, 30], ["ne", 40, -30], ["sw", -40, 30], ["nw", -40, -30],
    ]
    it.each(edges.flatMap((edge) => (["vertical", "horizontal"] as const).map((orientation) => [...edge, orientation] as const)))(
        "a borda %s (%i, %i) aumenta todos em 16:9 com a oposta parada, na %s",
        (edge, dx, dy, orientation) => {
            const { before, after, next, frame } = resize(free({ orientation }), edge, dx, dy)
            expect(next.tile).toBeGreaterThan(TILE)
            expect(frame.item.big).toEqual({ width: next.tile, height: tileHeight(next.tile!) })
            if (edge.includes("w")) expect(after.x + after.width).toBe(before.x + before.width)
            else expect(after.x).toBe(before.x)
            if (edge.includes("n")) expect(after.y + after.height).toBe(before.y + before.height)
            else expect(after.y).toBe(before.y)
            // E o caminho de volta diminui.
            expect(resize(free({ orientation }), edge, -dx, -dy).next.tile).toBeLessThan(TILE)
        },
    )
    it("no canto vale o eixo que mais variou", () => {
        expect(resize(free(), "se", 60, 4).next.tile).toBe(TILE + 60)
        expect(resize(free(), "se", 4, 90).next.tile).toBe(Math.floor(TILE + Math.round((90 * 16) / 9 / 2)))
    })
    it("para no mínimo legível e no fim da área", () => {
        expect(resize(free(), "e", -900, 0).next.tile).toBe(MIN_TILE)
        expect(resize(free(), "e", -900, 0, shape(2, 0, true)).next.tile).toBe(MIN_TOUCH_TILE)
        for (const [edge, dx, dy] of edges) {
            const { after } = resize(free(), edge, dx * 100, dy * 100)
            expect(after.x).toBeGreaterThanOrEqual(0)
            expect(after.y).toBeGreaterThanOrEqual(0)
            expect(after.x + after.width).toBeLessThanOrEqual(area.width)
            expect(after.y + after.height).toBeLessThanOrEqual(area.height)
        }
    })
    it("encostado à direita, redimensionar pela esquerda não o solta", () => {
        const { next, after } = resize(defaults.panel, "w", -50, 0)
        expect(next).toMatchObject({ dockX: "right", dockY: "top" })
        expect(after.x + after.width).toBe(area.width)
    })
    it.each([1, 6, 12].flatMap((count) => (["vertical", "horizontal"] as const).map((orientation) => [count, orientation] as const)))(
        "%i participantes na %s: cabem encolhendo até o mínimo, e depois a lista rola",
        (count, orientation) => {
            const panel: Panel = { ...defaults.panel, orientation },
                frame = measurePanel(shape(count), panel, area),
                list = placeCards(Array(count).fill(false), frame, orientation)
            expect(frame.width).toBeLessThanOrEqual(area.width)
            expect(frame.height).toBeLessThanOrEqual(area.height)
            expect(frame.tile).toBeGreaterThanOrEqual(MIN_TILE)
            expect(frame.tile).toBeLessThanOrEqual(TILE)
            expect(frame.overflow).toBe(count === 12)
            if (frame.overflow) expect(frame.tile).toBe(MIN_TILE)
            // O conteúdo que rola contém o último cartão inteiro.
            const last = list.cards.at(-1)!
            expect(last.x + last.width + PADDING).toBe(orientation === "horizontal" ? list.width : last.width + 2 * PADDING)
            expect(last.y + last.height + PADDING).toBeLessThanOrEqual(list.height)
            if (count > 1) {
                const [a, b] = list.cards
                expect(orientation === "vertical" ? b!.y - a!.y - a!.height : b!.x - a!.x - a!.width).toBe(GAP)
            }
        },
    )
    it("o tamanho escolhido é respeitado, e o excesso rola", () => {
        expect(measurePanel(shape(6), free({ tile: 240 }), area)).toMatchObject({ tile: 240, overflow: true, height: area.height })
        // No toque, um tamanho escolhido com o mouse não fica menor que os botões.
        expect(measurePanel(shape(1, 0, true), free({ tile: MIN_TILE }), area).tile).toBe(MIN_TOUCH_TILE)
    })
    it("numa área mínima o painel ainda cabe inteiro", () => {
        for (const orientation of ["vertical", "horizontal"] as const) {
            const frame = measurePanel(shape(4, 2), free({ orientation, tile: 400 }), { width: 150, height: 120 })
            expect(frame.width).toBeLessThanOrEqual(150)
            expect(frame.height).toBeLessThanOrEqual(120)
            expect(frame.item.big.width).toBeLessThan(150)
        }
    })
    it("só com recolhidos não há o que redimensionar", () => {
        const panel = free()
        expect(resizePanel(shape(0, 2), panel, { rect: show(panel, shape(0, 2)), tile: TILE }, { x: 0, y: 0, width: 900, height: 600 }, "se", area)).toBe(panel)
    })
})

describe("ordem", () => {
    it("a guardada vem primeiro, sem repetir, e quem é novo entra no fim", () => {
        expect(arrangeOrder(["a", "b", "d"], ["b", "c", "b"])).toEqual(["b", "a", "d"])
    })
    it("quem saiu mantém a vaga dele quando os outros trocam de lugar", () => {
        const saved = moveInOrder(["a", "b", "d"], ["a", "x", "b"], "d", 0)
        expect(saved).toEqual(["d", "x", "a", "b"])
        expect(arrangeOrder(["a", "b", "d", "x"], saved)).toEqual(["d", "x", "a", "b"])
        expect(moveInOrder(["a", "b"], [], "a", 9)).toEqual(["b", "a"])
        expect(moveInOrder(["a"], ["a"], "z", 0)).toEqual(["a"])
    })
})
