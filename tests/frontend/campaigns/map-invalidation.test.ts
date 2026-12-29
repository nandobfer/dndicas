import { expect, it, vi } from "vitest"
import { boxOf, damageLog, everywhere, onCanvas, prepared, traceBook, type Box, type Trace } from "@/features/campaigns/maps/invalidation"
import type { Frame } from "@/features/campaigns/maps/renderer"
import { MAX_COMPOSE_DIRTY } from "@/features/vtt-engine/contracts"

const view = { width: 100, height: 80, x: 10, y: 0, zoom: 2, density: 1 }
const trace = (id: string, box: Box, ...parts: unknown[]): Trace => ({ id, parts: [...parts, ...box], box: () => box })

it("junta os pedidos do quadro e devolve cada um uma vez só", () => {
    const log = damageLog()
    log.add("camera")
    expect(log.take()).toMatchObject({ content: false, back: { asked: false, full: false }, front: { full: false } })
    log.add({ surface: "back", boxes: [[0, 0, 1, 1]] })
    log.add({ surface: "back", boxes: [[2, 2, 1, 1]] })
    log.add("camera")
    expect(log.take()).toMatchObject({ content: true, back: { asked: true, full: false, boxes: [[0, 0, 1, 1], [2, 2, 1, 1]] }, front: { asked: false } })
    expect(log.take()).toMatchObject({ content: false, back: { boxes: [] } })
})
it("sem dizer o quê, refaz tudo, e um pedido menor depois não desfaz isso", () => {
    const log = damageLog()
    log.add()
    log.add({ surface: "back", boxes: [[0, 0, 1, 1]] })
    log.add("described")
    expect(log.take()).toMatchObject({ back: { full: true }, front: { full: true } })
    log.add({ surface: "back" })
    expect(log.take()).toMatchObject({ back: { full: true }, front: { full: false } })
})
it("marca onde o elemento estava e onde está, e só o que mudou", () => {
    const diff = traceBook()
    expect(diff([trace("a", [0, 0, 1, 1]), trace("b", [5, 5, 1, 1])])).toHaveLength(2)
    expect(diff([trace("a", [0, 0, 1, 1]), trace("b", [5, 5, 1, 1])])).toEqual([])
    expect(diff([trace("a", [2, 0, 1, 1]), trace("b", [5, 5, 1, 1])])).toEqual([[0, 0, 1, 1], [2, 0, 1, 1]])
    expect(diff([trace("a", [2, 0, 1, 1], "vermelho"), trace("b", [5, 5, 1, 1])])).toHaveLength(2)
    expect(diff([trace("b", [5, 5, 1, 1])])).toEqual([[2, 0, 1, 1]])
    expect(diff([])).toEqual([[5, 5, 1, 1]])
})
it("leva a região para o Canvas com folga, corta na borda e ignora o que está fora", () => {
    expect(onCanvas([[10, 10, 5, 5], [0, 0, 1, 1], [900, 0, 5, 5]], view)).toEqual([[28, 18, 14, 14], [8, 0, 6, 4]])
    expect(onCanvas([everywhere()], view)).toEqual([[0, 0, 100, 80]])
})
it("limite que não é número não vira região, e regiões demais viram uma só", () => {
    expect(onCanvas([[NaN, 0, 1, 1]], view)).toBeNull()
    const many = Array.from({ length: MAX_COMPOSE_DIRTY + 1 }, (_, i): Box => [i % 40, 5, 1, 1])
    expect(onCanvas(many, view)).toEqual([[8, 8, 84, 6]])
})
it("a caixa cobre todos os pontos, com a folga", () => {
    expect(boxOf([{ x: 5, y: -1 }, { x: 1, y: 3 }], 1)).toEqual([0, -2, 6, 6])
})
it("a conta da camada roda uma vez por quadro, com ou sem descrição", () => {
    const compute = vi.fn(() => ({})),
        layer = prepared(compute),
        frame = {} as Frame
    const described = layer.describe(frame)
    expect(layer.paint(frame)).toBe(described)
    expect(compute).toHaveBeenCalledTimes(1)
    layer.paint(frame)
    expect(compute).toHaveBeenCalledTimes(2)
})
