import { describe, expect, it } from "vitest"
import { arrangeOrder, BAR_TOUCH_HEIGHT, BAR_TOUCH_WIDTH, GAP, measurePanel, MIN_TILE, MIN_TOUCH_TILE, moveInOrder, movePanel, PADDING, placeBar, placeCards, placePanel, placeRequests, REQUESTS_LEAST_HEIGHT, REQUESTS_WIDTH, resizePanel, SMALL_TOUCH_HEIGHT, SNAP, TILE, tileHeight, type Shape } from "@/features/campaigns/call/layout"
import { defaults, type Panel } from "@/features/campaigns/call/preferences"
import { resizeWindow, type WindowEdge, type WindowRect } from "@/components/ui/glass-window-bounds"

const area = { width: 1000, height: 700 }
const shape = (big: number, small = 0, touch = false): Shape => ({ big, small, touch })
const free = (patch: Partial<Panel> = {}): Panel => ({ x: 300, y: 200, orientation: "vertical", collapsed: false, ...patch })
const show = (panel: Panel, of = shape(2), space = area) => placePanel(panel, measurePanel(of, panel, space), space)
/** O gesto como o painel o faz: o retângulo pedido pelo ponteiro vem de `resizeWindow`. */
function resize(panel: Panel, edge: WindowEdge, dx: number, dy: number, of = shape(2), space = area) {
    const frame = measurePanel(of, panel, space),
        rect = placePanel(panel, frame, space)
    const to = resizeWindow({ rect, edge, dx, dy, min: { width: 0, height: 0 }, area: { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity } })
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
    it.each([4, 26, 2 * SNAP])("com só %i px de curso ainda dá para soltar no meio, e as duas bordas grudam", (slack) => {
        const size = { width: area.width - slack, height: area.height - slack },
            half = slack / 2,
            start = { ...defaults.panel, tile: 300 }
        const next = movePanel(start, { x: half, y: half, ...size }, area)
        expect(next).toMatchObject({ dockX: undefined, dockY: undefined, x: half, y: half })
        expect(placePanel(next, size, area)).toMatchObject({ x: half, y: half })
        expect(movePanel(start, { x: 0, y: slack, ...size }, area)).toMatchObject({ dockX: "left", dockY: "bottom" })
        expect(movePanel(start, { x: slack, y: 0, ...size }, area)).toMatchObject({ dockX: "right", dockY: "top" })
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
    it.each([
        ["vertical", "s", 0, 40], ["vertical", "n", 0, -40], ["vertical", "sw", -4, 60],
        ["horizontal", "e", 40, 0], ["horizontal", "w", -40, 0], ["horizontal", "se", 60, 4],
    ] as const)("com a lista já rolando na %s, puxar %s para fora (%i, %i) amplia os vídeos dentro da área", (orientation, edge, dx, dy) => {
        for (const count of [6, 12]) {
            // Com 6, a lista enche a área encolhendo os vídeos, sem rolar ainda. A borda também não tem para onde ir.
            const panel: Panel = { ...defaults.panel, orientation },
                { before, after, next, frame } = resize(panel, edge, dx, dy, shape(count)),
                tile = measurePanel(shape(count), panel, area).tile
            expect(next.tile! - tile).toBe(Math.round(orientation === "vertical" ? (Math.abs(dy) * 16) / 9 : Math.abs(dx)))
            expect(frame.overflow).toBe(true)
            const along = orientation === "vertical" ? "height" : "width"
            expect(after[along]).toBe(area[along])
            expect(after.x + after.width).toBe(area.width)
            expect(after.y).toBe(0)
            expect(before.width).toBeLessThanOrEqual(area.width)
            // Sem limite do ponteiro, ainda cabe um vídeo inteiro.
            const huge = resize(panel, edge, dx * 100, dy * 100, shape(count))
            expect(huge.after.width).toBeLessThanOrEqual(area.width)
            expect(huge.after.height).toBeLessThanOrEqual(area.height)
            expect(huge.frame.item.big.height).toBeLessThan(area.height)
            // E o caminho de volta diminui o que foi ampliado.
            expect(resize(next, edge, -dx, -dy, shape(count)).next.tile).toBeLessThan(next.tile!)
        }
    })
    // Celular de 568 × 320 deitado, em "Ver como": sobram 468 × 75.
    it.each([[1, 0], [6, 0], [0, 6], [2, 3]])("em 75 px de altura a barra cabe inteira ao lado da lista: %i abertos e %i recolhidos", (big, small) => {
        const tight = { width: 468, height: 75 }
        for (const orientation of ["vertical", "horizontal"] as const) {
            const panel: Panel = { ...defaults.panel, orientation },
                frame = measurePanel(shape(big, small, true), panel, tight),
                rect = placePanel(panel, frame, tight),
                bar = placeBar(rect, frame, true)
            expect(rect.width).toBeLessThanOrEqual(tight.width)
            expect(rect.height).toBeLessThanOrEqual(tight.height)
            // Alça e dois botões de 44 px, os recuos e as bordas.
            expect(bar.width).toBeGreaterThanOrEqual(3 * 44 + 8 + 2)
            expect(bar.height).toBeGreaterThanOrEqual(44 + 2)
            // E ao lado dela cabem um recolhido inteiro, na altura, e um cartão, na largura.
            expect(rect.height - 2 - 2 * PADDING).toBeGreaterThanOrEqual(SMALL_TOUCH_HEIGHT)
            expect(rect.width - bar.width - 2 * PADDING).toBeGreaterThanOrEqual(big && !small ? frame.tile : frame.item.small.width)
            if (small) expect(frame.item.small.width).toBeGreaterThanOrEqual(MIN_TOUCH_TILE)
        }
    })
    it("a barra não encolhe com os vídeos em nenhuma área", () => {
        for (const width of [200, 344, 468, 900])
            for (const height of [20, 60, 110, 160, 300])
                for (const orientation of ["vertical", "horizontal"] as const) {
                    const panel = free({ orientation }),
                        frame = measurePanel(shape(2, 1, true), panel, { width, height }),
                        bar = placeBar(placePanel(panel, frame, { width, height }), frame, true)
                    expect(bar.width).toBeGreaterThanOrEqual(BAR_TOUCH_WIDTH + 2)
                    expect(bar.height).toBeGreaterThanOrEqual(BAR_TOUCH_HEIGHT + 2)
                }
    })
    it("só com recolhidos não há o que redimensionar", () => {
        const panel = free()
        expect(resizePanel(shape(0, 2), panel, { rect: show(panel, shape(0, 2)), tile: TILE }, { x: 0, y: 0, width: 900, height: 600 }, "se", area)).toBe(panel)
    })
})

describe("pedidos de travessia", () => {
    const cross = (a: WindowRect, b: WindowRect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
    /** O retângulo da lista cheia, com as contas da classe de `FloorRequests`, inclusive a altura mínima: ela pode ir até 8 px abaixo da área. */
    function requests(panel: Panel, of: Shape, space: typeof area) {
        const frame = measurePanel(of, panel, space),
            rect = placePanel(panel, frame, space),
            bar = placeBar(rect, frame, of.touch),
            { top, right, bottom, width, tight } = placeRequests(rect, bar, space),
            most = Math.max(REQUESTS_LEAST_HEIGHT, space.height + 8 - top - bottom)
        return { rect, bar, tight, list: { x: space.width - right - width, y: top, width, height: most } }
    }
    it("no lugar padrão, a lista abre à esquerda do painel, sem cobrir nada dele", () => {
        const { rect, list } = requests(defaults.panel, shape(3), area)
        expect(cross(rect, list)).toBe(false)
        expect(list).toMatchObject({ y: 0, width: REQUESTS_WIDTH, x: rect.x - 8 - REQUESTS_WIDTH })
    })
    it("longe do canto, a lista fica no lugar dela", () => {
        expect(requests(free(), shape(2), area).list).toMatchObject({ x: area.width - REQUESTS_WIDTH, y: 0, height: area.height + 8 })
    })
    it.each([
        ["desktop", { width: 1000, height: 700 }, false],
        ["celular em pé", { width: 344, height: 560 }, true],
        ["celular deitado", { width: 560, height: 190 }, true],
        ["celular deitado em Ver como", { width: 468, height: 75 }, true],
        ["celular deitado, com menos largura", { width: 440, height: 75 }, true],
        ["celular deitado, no menor tamanho", { width: 346, height: 60 }, true],
    ] as const)("em nenhum lugar do painel a lista cobre a alça ou os botões: %s", (_, space, touch) => {
        for (const orientation of ["vertical", "horizontal"] as const)
            for (const collapsed of [false, true])
                for (const of of [shape(1, 0, touch), shape(0, 3, touch), shape(8, 2, touch)])
                    for (const dockX of ["left", "right", undefined] as const)
                        for (const dockY of ["top", "bottom", undefined] as const) {
                            const { bar, list, tight } = requests({ x: space.width / 3, y: space.height / 3, dockX, dockY, orientation, collapsed }, of, space)
                            // Sem lugar, os pedidos vão para o cabeçalho, e só numa área baixa.
                            if (tight) {
                                expect(space.height).toBeLessThanOrEqual(190)
                                continue
                            }
                            expect(cross(bar, list), JSON.stringify({ orientation, collapsed, of, dockX, dockY, bar, list })).toBe(false)
                            // O pedido continua legível.
                            expect(list.width).toBeGreaterThanOrEqual(130)
                            expect(list.x).toBeGreaterThanOrEqual(-0.01)
                        }
    })
    it.each([
        ["recolhido no meio da base", { width: 440, height: 75 }, { collapsed: true, dockX: undefined, dockY: "bottom", x: 128 }, { x: 128, y: 29, width: 184, height: 46 }],
        ["aberto em linha, de ponta a ponta", { width: 310, height: 75 }, { orientation: "horizontal" }, { x: 0, y: 0, width: 310, height: 46 }],
    ] as const)("painel %s: sem espaço em volta da barra, a lista não abre sobre a mesa", (_, space, patch, bar) => {
        const spot = requests({ ...defaults.panel, ...patch }, shape(0, 2, true), space)
        expect(spot.bar).toEqual(bar)
        expect(spot.tight).toBe(true)
    })
    it("em nenhuma posição de nenhuma área pequena a lista cruza a barra", () => {
        for (let width = 200; width <= 620; width += 14)
            for (let height = 48; height <= 240; height += 9)
                for (const patch of [{}, { collapsed: true }, { orientation: "horizontal" }] as const)
                    for (const of of [shape(0, 2, true), shape(8, 0, true)])
                        for (let x = 0; x <= width; x += 31)
                            for (let y = 0; y <= height; y += 13) {
                                const { bar, list, tight } = requests(free({ x, y, ...patch }), of, { width, height })
                                if (!tight && cross(bar, list)) expect.fail(JSON.stringify({ width, height, patch, of, x, y, bar, list }))
                            }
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
