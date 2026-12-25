import { describe, expect, it } from "vitest"
import { graphDifference } from "@/features/campaigns/barriers/difference"
import { resolveBlockingSegments, resolveSightSegments, resolveVoidSegments, setWallKind, wallKind, type WallKind } from "@/features/campaigns/barriers/geometry"
import { connect, contoursOf, drawWalls } from "@/features/campaigns/barriers/graph"
import { mergeGraph } from "@/features/campaigns/barriers/merge"
import { geometryText, nameContours, readReview, retype } from "@/features/campaigns/barriers/review"
import { emptyGraph, graph as schema, type Graph } from "@/features/campaigns/barriers/schema"
import { reconcile } from "@/features/campaigns/battlemaps/reconciliation"
import { mergeSaved, missingFrom } from "@/features/campaigns/server/battlemaps/geometry"
import { corridor } from "./barrier-fixture"

// DND-162: parede invisível, que impede a passagem sem tapar a visão nem a luz.
const uid = () => crypto.randomUUID()
const box = (x: number, y: number, side = 70) => [[x, y], [x + side, y], [x + side, y + side], [x, y + side], [x, y]].map(([x, y]) => ({ x: x!, y: y! }))
const drawn = (...shapes: [ReturnType<typeof box>, WallKind?][]): Graph => {
    const g = { ...emptyGraph(), enabled: true }
    for (const [points, kind] of shapes) drawWalls(g, points, uid, kind)
    return g
}
const typed = (g: Graph, kind: WallKind, index = 0) => {
    const next = structuredClone(g)
    setWallKind(next.walls[index]!, kind)
    return next
}
const kindsOf = (g: Graph) => g.walls.map(wallKind)
/** A mesma geometria com outros identificadores, como a que vem do battlemap. */
const copy = (g: Graph): Graph => JSON.parse([...new Set(JSON.stringify(g).match(/[0-9a-f-]{36}/g))].reduce((text, id) => text.replaceAll(id, uid()), JSON.stringify(g)))

describe("tipo da parede", () => {
    it("a invisível barra como a comum, mas não entra na visão nem na luz", () => {
        const plain = drawn([box(0, 0)]),
            clear = retype(plain, new Map(plain.walls.map((w) => [w.id, "clear" as const])))
        expect(resolveBlockingSegments(clear)).toEqual(resolveBlockingSegments(plain))
        expect(resolveSightSegments(plain)).toHaveLength(4)
        expect(resolveSightSegments(clear)).toEqual([])
        // O jogador recebe o mesmo que receberia de uma beirada de abismo: nada distingue os dois.
        expect(resolveVoidSegments(clear)).toEqual(resolveVoidSegments(drawn([box(0, 0), "edge"])))
    })
    it("a porta secreta fechada segue a parede: a sombra não revela onde ela está", () => {
        const g = typed(corridor(false, true), "clear")
        expect(resolveSightSegments(g)).toEqual([])
        expect(resolveBlockingSegments(g).length).toBeGreaterThan(0)
    })
    it("uma parede não é invisível e beirada ao mesmo tempo, e um grafo antigo continua valendo", () => {
        const g = corridor()
        expect(schema.safeParse(g).success).toBe(true)
        expect(schema.safeParse(typed(g, "clear")).success).toBe(true)
        expect(schema.safeParse({ ...g, walls: [{ ...g.walls[0], void: true, seeThrough: true }] }).success).toBe(false)
        expect(schema.safeParse({ ...g, walls: [{ ...g.walls[0], seeThrough: false }] }).success).toBe(false)
    })
    it("voltar para comum não deixa resto", () => {
        const g = corridor()
        expect(JSON.stringify(typed(typed(g, "clear"), "solid"))).toBe(JSON.stringify(g))
    })
    it("dividir uma parede mantém o tipo nas duas partes", () => {
        const g = typed(corridor(), "clear")
        connect(g, { x: 105, y: -35 }, uid)
        expect(kindsOf(g)).toEqual(["clear", "clear"])
    })
})

describe("edições ao mesmo tempo", () => {
    const base = corridor()
    it("a troca de tipo se junta a outra edição, nos dois sentidos", () => {
        const moved = structuredClone(base)
        moved.vertices[0]!.x++
        expect(kindsOf(mergeGraph(base, typed(base, "clear"), moved))).toEqual(["clear"])
        const clear = typed(base, "clear"),
            other = structuredClone(clear)
        other.vertices[0]!.x++
        const back = mergeGraph(clear, typed(clear, "solid"), other)
        expect(back.walls[0]).not.toHaveProperty("seeThrough")
        expect(back.vertices[0]!.x).toBe(base.vertices[0]!.x + 1)
    })
    it("dois tipos diferentes na mesma parede são conflito", () => {
        const clear = typed(base, "clear")
        expect(() => mergeGraph(base, clear, typed(base, "edge"))).toThrow()
        expect(() => mergeGraph(base, typed(base, "edge"), clear)).toThrow()
        expect(kindsOf(mergeGraph(base, clear, clear))).toEqual(["clear"])
    })
    it("o descarte conta a parede que só mudou de tipo", () => {
        expect(graphDifference(typed(base, "clear"), base)).toMatchObject({ walls: 1, doors: 0 })
        expect(graphDifference(base, base)).toMatchObject({ walls: 0 })
    })
})

describe("paredes do battlemap sobre a cena", () => {
    const saved = drawn([box(0, 0), "clear"])
    const scene = copy(retype(saved, new Map([[saved.walls[0]!.id, "solid"]])))
    it("vale o tipo que está na cena, e a oferta não volta para sempre", () => {
        expect(missingFrom(scene, saved)).toBe(false)
        expect(kindsOf(mergeSaved(scene, saved).graph)).toEqual(["solid", "clear", "clear", "clear"])
        const { graph, ...summary } = reconcile(scene, saved, false)
        expect(kindsOf(graph)).toEqual(["solid", "clear", "clear", "clear"])
        expect(summary).toMatchObject({ retyped: 1, conflicts: 0, added: 0 })
    })
    it("substituir traz os tipos do battlemap, e a parede nova chega com o dela", () => {
        expect(kindsOf(reconcile(scene, saved, true).graph)).toEqual(Array(4).fill("clear"))
        expect(kindsOf(mergeSaved(emptyGraph(), saved).graph)).toEqual(Array(4).fill("clear"))
    })
    it("beirada de vazio no lugar de uma parede continua conflito", () => {
        const edge = drawn([box(0, 0), "edge"])
        expect(mergeSaved(scene, edge).conflicts).toBeGreaterThan(0)
        expect(reconcile(scene, edge, false).conflicts).toBeGreaterThan(0)
    })
})

describe("revisão: o que a IA pode mudar", () => {
    const g = drawn([box(0, 0)], [box(200, 0)], [box(400, 0), "edge"])
    g.doors.push({ id: uid(), wall: g.walls[5]!.id, start: 0.2, end: 0.6, open: false, locked: false, secret: true, revision: 0 })
    const contours = nameContours(g)
    const row = (over: object = {}) => ({ walls: ["c1"], to: "invisible", building: "Celeiro", reason: "Telhado.", sure: true, ...over })
    const ids = (from: number, to: number) => g.walls.slice(from, to).map((w) => w.id)

    it("numera cada contorno fechado e deixa a beirada de vazio fora", () => {
        expect(contoursOf(g)).toHaveLength(3)
        expect(contours.map(({ label, walls }) => [label, walls.length])).toEqual([["c1", 4], ["c2", 4]])
    })
    it("aceita contorno inteiro ou trecho, e ignora desconhecido, repetido e o que já tem o tipo", () => {
        const groups = readReview({ changes: [row({ walls: ["c1", "c1-2", "c9", "c3"] }), row({ walls: ["C2-1"], to: "common" })] }, contours)
        expect(groups).toEqual([{ name: "Celeiro", reason: "Telhado.", to: "clear", walls: ids(0, 4).map((id) => ({ id })) }])
    })
    it("marca para conferir a dúvida da IA, a porta e o cômodo ao lado", () => {
        const [doubt] = readReview({ changes: [row({ sure: false })] }, contours)!
        expect(doubt!.walls.every((wall) => wall.check === "doubt")).toBe(true)
        const [door] = readReview({ changes: [row({ walls: ["c2"] })] }, contours)!
        expect(door!.walls.map((wall) => wall.check)).toEqual(ids(4, 8).map((id) => (id === g.doors[0]!.wall ? "door" : undefined)))
        const [room] = readReview({ changes: [row()] }, contours, ({ a, b }) => a.y === 0 && b.y === 0)!
        expect(room!.walls.filter((wall) => wall.check === "room")).toHaveLength(1)
    })
    it("lista vazia é resposta válida; outro formato, não", () => {
        expect(readReview({ changes: [] }, contours)).toEqual([])
        for (const answer of [null, {}, { changes: "c1" }, { changes: [{ walls: "c1" }] }]) expect(readReview(answer, contours)).toBeNull()
    })
    it("a troca só mexe no tipo, e nunca numa beirada", () => {
        const next = retype(g, new Map(g.walls.map((w) => [w.id, "clear" as const])))
        expect(kindsOf(next)).toEqual([...Array(8).fill("clear"), ...Array(4).fill("edge")])
        expect([next.vertices, next.doors]).toEqual([g.vertices, g.doors])
        expect(kindsOf(g).slice(0, 8)).toEqual(Array(8).fill("solid"))
    })
    it("abrir uma porta ou mudar a luz não invalida a análise; mover, trocar tipo ou mapa, sim", () => {
        const same = structuredClone(g)
        Object.assign(same.doors[0]!, { open: true, secret: false, revision: 4 })
        same.ambient = { level: "dark", shared: false, color: "#000000", intensity: 0 }
        same.walls.reverse()
        expect(geometryText("m", same)).toBe(geometryText("m", g))
        const slid = structuredClone(g),
            door = structuredClone(g)
        slid.vertices[0]!.x++
        door.doors[0]!.end = 0.7
        for (const [map, other] of [["m", slid], ["m", door], ["m", typed(g, "clear")], ["n", g]] as const) expect(geometryText(map, other)).not.toBe(geometryText("m", g))
    })
})
