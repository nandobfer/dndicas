import { describe, expect, it } from "vitest"
import { anchorOf, distanceToPath, inArea, insideImage, markAt, scalePoints } from "@/features/campaigns/atlas/geometry"
import { keepTraces, projectRoute, stopNumbers } from "@/features/campaigns/atlas/journeys"
import { journeyInputSchema, markInputSchema, placeInputSchema } from "@/features/campaigns/atlas/schema"
import { makesCycle, outline, trailOf, visibleTree } from "@/features/campaigns/atlas/tree"

const row = (id: string, parentId: string | null = null) => ({ id, parentId, entryId: `e-${id}` })
const world = [row("mundo"), row("regiao", "mundo"), row("cidade", "regiao"), row("taverna", "cidade"), row("porto", "regiao")]
const byId = (rows: typeof world) => new Map(rows.map((item) => [item.id, item]))

describe("hierarquia do atlas", () => {
    it("recusa ciclo direto e indireto", () => {
        const places = byId(world)
        expect(makesCycle(places, "regiao", "regiao")).toBe(true)
        expect(makesCycle(places, "regiao", "taverna")).toBe(true)
        expect(makesCycle(places, "porto", "taverna")).toBe(false)
        expect(makesCycle(places, "regiao", null)).toBe(false)
    })

    it("monta a trilha e a lista, e um ciclo antigo não trava a leitura", () => {
        expect(trailOf(byId(world), "taverna").map((item) => item.id)).toEqual(["mundo", "regiao", "cidade", "taverna"])
        expect(outline(world).map((item) => [item.id, item.depth])).toEqual([["mundo", 0], ["regiao", 1], ["cidade", 2], ["taverna", 3], ["porto", 2]])
        const loop = [row("a", "b"), row("b", "a")]
        expect(trailOf(byId(loop), "a")).toHaveLength(2)
        expect(outline(loop)).toEqual([])
    })

    it("o filho de um lugar oculto sobe para o ancestral visível, no lugar em que o pai estava", () => {
        const seen = visibleTree(world, (item) => !["cidade", "mundo"].includes(item.id))
        expect(seen.map((item) => [item.id, item.parentId])).toEqual([["regiao", null], ["taverna", "regiao"], ["porto", "regiao"]])
    })
})

describe("geometria do atlas", () => {
    const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]
    it("acha o caminho perto do toque e a menor área que o contém", () => {
        const big = { id: "big", shape: "area" as const, points: square.map(({ x, y }) => ({ x: x * 10, y: y * 10 })) }
        const small = { id: "small", shape: "area" as const, points: square }
        const path = { id: "path", shape: "path" as const, points: [{ x: 0, y: 50 }, { x: 100, y: 50 }] }
        expect(inArea({ x: 5, y: 5 }, square)).toBe(true)
        expect(inArea({ x: 15, y: 5 }, square)).toBe(false)
        expect(distanceToPath({ x: 50, y: 55 }, path.points)).toBe(5)
        expect(markAt([big, small, path], { x: 5, y: 5 }, 3)?.id).toBe("small")
        expect(markAt([big, small, path], { x: 50, y: 52 }, 3)?.id).toBe("path")
        expect(markAt([big, small, path], { x: 500, y: 500 }, 3)).toBeNull()
        expect(anchorOf("path", [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }])).toEqual({ x: 10, y: 0 })
    })
    it("recusa coordenada fora da imagem ou não finita, e ajusta em proporção", () => {
        const image = { width: 100, height: 50 }
        expect(insideImage([{ x: 100, y: 50 }], image)).toBe(true)
        expect(insideImage([{ x: 101, y: 0 }], image)).toBe(false)
        expect(insideImage([{ x: NaN, y: 0 }], image)).toBe(false)
        expect(scalePoints([{ x: 50, y: 25 }], image, { width: 200, height: 25 })).toEqual([{ x: 100, y: 12.5 }])
    })
    it("os contratos pedem os pontos de cada forma e um só jeito de criar um lugar", () => {
        const mark = { color: "#fbbf24", label: "Estrada" }
        expect(markInputSchema.safeParse({ ...mark, shape: "area", points: [{ x: 1, y: 1 }, { x: 2, y: 2 }] }).success).toBe(false)
        expect(markInputSchema.safeParse({ ...mark, shape: "point", points: [{ x: Infinity, y: 1 }] }).success).toBe(false)
        expect(markInputSchema.safeParse({ ...mark, shape: "path", points: Array.from({ length: 201 }, (_, x) => ({ x, y: 1 })) }).success).toBe(false)
        expect(markInputSchema.safeParse({ ...mark, label: "", shape: "point", points: [{ x: 1, y: 1 }] }).success).toBe(false)
        expect(placeInputSchema.safeParse({}).success).toBe(false)
        expect(placeInputSchema.safeParse({ title: "Vila", entryId: "a".repeat(24) }).success).toBe(false)
        expect(journeyInputSchema.safeParse({ kind: "traveled", name: "x", color: "#ffffff", visibility: { mode: "members", memberIds: [] } }).success).toBe(false)
    })
})

describe("rotas num mapa", () => {
    const places = byId(world)
    const point = { cidade: { x: 10, y: 10 }, porto: { x: 90, y: 10 }, taverna: { x: 5, y: 5 } }
    const stops = ["cidade", "taverna", "porto"].map((id) => ({ id: `s-${id}`, entryId: `e-${id}`, title: id }))
    const order = stops.map((item) => item.id)
    const region = new Map([["e-cidade", point.cidade], ["e-porto", point.porto]])

    it("a parada de dentro da cidade aparece no ponto da cidade, e as seguidas viram uma", () => {
        const route = projectRoute({ nodeId: "regiao", places, points: region, stops, traces: [], order })
        expect(route.stops).toEqual([{ point: point.cidade, numbers: [1, 2], titles: ["cidade", "taverna"] }, { point: point.porto, numbers: [3], titles: ["porto"] }])
        expect(route.lines).toEqual([[point.cidade, point.porto]])
    })
    it("no mapa da cidade só entra o que está nele", () => {
        const route = projectRoute({ nodeId: "cidade", places, points: new Map([["e-taverna", point.taverna]]), stops, traces: [], order })
        expect(route.stops.map((item) => item.titles)).toEqual([["taverna"]])
        expect(route.lines).toEqual([])
    })
    it("só há linha, reta ou desenhada, entre paradas vizinhas na viagem original", () => {
        const trace = { nodeId: "regiao", from: "s-taverna", to: "s-porto", points: [{ x: 50, y: 40 }] }
        const drawn = projectRoute({ nodeId: "regiao", places, points: region, stops, traces: [trace], order })
        expect(drawn.lines).toEqual([[point.cidade, { x: 50, y: 40 }, point.porto]])
        const skipped = { ...trace, from: "s-cidade" }
        const partial = projectRoute({ nodeId: "regiao", places, points: region, stops: [stops[0]!, stops[2]!], traces: [skipped], order })
        expect(partial.stops.map((item) => item.numbers)).toEqual([[1], [2]])
        expect(partial.lines).toEqual([])
        expect(keepTraces([trace, skipped], stops)).toEqual([trace])
    })
    it("numera em faixas", () => {
        expect(stopNumbers([3, 4, 5])).toBe("3–5")
        expect(stopNumbers([2, 7, 8])).toBe("2, 7–8")
    })
})
