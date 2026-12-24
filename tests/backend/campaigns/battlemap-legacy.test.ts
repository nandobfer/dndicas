import { describe, expect, it } from "vitest"
import sharp from "sharp"
import { spatialIndex } from "@/features/campaigns/barriers/collision"
import { resolveBlockingSegments, wallsOf } from "@/features/campaigns/barriers/geometry"
import { compilePlan } from "@/features/campaigns/battlemaps/geometry"
import type { Draft, Layout } from "@/features/campaigns/battlemaps/schema"
import { validate } from "@/features/campaigns/battlemaps/validation"
import { surveyTerrain } from "@/features/campaigns/cast/distribution/spots"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { reference } from "@/features/campaigns/server/battlemaps/artwork"
import { imagePrompt } from "@/features/campaigns/server/battlemaps/prompts"

/** Plantas por retângulos, anteriores ao DND-158: nada muda para elas (paredes, referência da arte e posições). */
const S = initialGrid.size
const PLANS: Record<"indoor" | "mixed", Layout> = {
    indoor: {
        rooms: [{ name: "Salão", x: 1, y: 1, w: 5, h: 5 }, { name: "Cela", x: 6, y: 1, w: 3, h: 3 }],
        openings: [{ axis: "y", x: 1, y: 2, width: 2, kind: "entry" }, { axis: "y", x: 6, y: 2, width: 1, kind: "locked" }],
        lights: [],
    },
    mixed: {
        environment: "mixed",
        rooms: [{ name: "Estábulo", x: 1, y: 5, w: 4, h: 3 }],
        openings: [{ axis: "x", x: 2, y: 5, width: 2, kind: "door" }],
        lights: [],
        paths: [{ name: "Estrada", width: 2, points: [{ x: 0, y: 3 }, { x: 10, y: 3 }] }],
        features: [{ name: "Poço", kind: "water", x: 7, y: 6, w: 1, h: 1 }, { name: "Mesa", kind: "object", x: 1, y: 6, w: 1, h: 1 }],
        solids: [{ name: "Rochedo", kind: "rock", x: 8, y: 0, w: 2, h: 2 }],
    },
}
function draft(kind: keyof typeof PLANS) {
    const plan = PLANS[kind],
        graph = compilePlan(plan, initialGrid, 10, 8)
    return {
        settings: { name: "Mapa", description: "Um lugar", style: "tinta", environment: plan.environment, columns: 10, rows: 8, distance: 1.5, unit: "m" },
        grid: initialGrid, width: 10 * S, height: 8 * S,
        current: { graph, plan, checked: false, lights: [], issues: [], rejected: [], resolved: [] },
    } as unknown as Draft
}
const lines = (d: Draft) => [...wallsOf(d.current.graph).values()].map(({ a, b }) => [a.x, a.y, b.x, b.y].map((n) => n / S).join(",")).sort()
function survey(d: Draft) {
    const solid = spatialIndex([...wallsOf(d.current.graph).values()]),
        passable = spatialIndex(resolveBlockingSegments({ ...d.current.graph, doors: d.current.graph.doors.map((door) => ({ ...door, open: true, locked: false })) }))
    return surveyTerrain({ grid: initialGrid, width: d.width, height: d.height, solid, passable, plan: { layout: d.current.plan!, grid: initialGrid, columns: 10, rows: 8 }, areas: [] })!
}
async function pixels(d: Draft, points: [number, number][]) {
    const { data, info } = await sharp(await reference(d)).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    return points.map(([x, y]) => data.subarray((Math.round(y * S) * info.width + Math.round(x * S)) * 3).subarray(0, 3).toString("hex"))
}

describe("plantas por retângulos", () => {
    it("interior sem ambiente", async () => {
        const d = draft("indoor")
        expect(validate(d, d.current)).toBeUndefined()
        expect(lines(d)).toMatchInlineSnapshot(`
          [
            "1,1,1,2",
            "1,1,6,1",
            "1,4,1,6",
            "1,6,6,6",
            "6,1,6,2",
            "6,1,9,1",
            "6,2,6,3",
            "6,3,6,4",
            "6,4,6,6",
            "6,4,9,4",
            "9,1,9,4",
          ]
        `)
        expect(d.current.graph.doors).toMatchObject([{ locked: true, start: 0, end: 1 }])
        expect(survey(d).drawing()).toMatchInlineSnapshot(`
          [
            "##########",
            "#........#",
            "#........#",
            "#........#",
            "#.....####",
            "#.....####",
            "##########",
            "##########",
          ]
        `)
        expect(await pixels(d, [[3.5, 3.5], [0.4, 0.4], [3, 1], [1, 3], [7.5, 2.5]])).toMatchInlineSnapshot(`
          [
            "c4bba6",
            "3d3936",
            "171413",
            "c4bba6",
            "c4bba6",
          ]
        `)
        expect(imagePrompt(d, "4:3")).toMatchInlineSnapshot(`
          "Um lugar
          tinta
          Battlemap ortográfico visto de cima. Preserve exatamente as margens, pisos, paredes e vãos da referência. Sem grade, letras, legendas, símbolos, portas secretas visíveis, criaturas ou perspectiva. "
        `)
    })
    it("misto", async () => {
        const d = draft("mixed")
        expect(validate(d, d.current)).toBeUndefined()
        expect(lines(d)).toMatchInlineSnapshot(`
          [
            "1,5,1,8",
            "1,5,2,5",
            "2,5,4,5",
            "4,5,5,5",
            "5,5,5,8",
            "8,0,8,2",
            "8,2,10,2",
          ]
        `)
        expect(survey(d).drawing()).toMatchInlineSnapshot(`
          [
            "........##",
            "........##",
            "..........",
            "..........",
            "..........",
            "..........",
            ".#.....~..",
            "..........",
          ]
        `)
        expect(await pixels(d, [[6, 1], [5, 3], [9, 1], [7.5, 6.5], [3.5, 6.5], [1, 6.5]])).toMatchInlineSnapshot(`
          [
            "7f9a5b",
            "c39a5f",
            "77736c",
            "4f86a8",
            "c4bba6",
            "171413",
          ]
        `)
        expect(imagePrompt(d, "4:3")).toMatchInlineSnapshot(`
          "Um lugar
          tinta
          Battlemap ortográfico visto de cima. Preserve exatamente a posição e o tamanho dos caminhos, elementos e obstáculos da referência. O terreno em verde continua sem interrupção até a borda da imagem, sem moldura nem margem escura; troque a cor chapada pela textura do lugar descrito. Lugar ao ar livre com construções: só os cômodos da referência aparecem por dentro. As demais construções aparecem por fora, com telhado. Não desenhe paredes de contorno no mapa. Área do mapa: de 3.125% a 96.875% da largura e de 0% a 100% da altura da imagem inteira. Só ela será aproveitada: o resto será cortado. Mantenha dentro dela todos os caminhos, elementos e obstáculos, sem ampliar nem deslocar a cena; fora dela, apenas continue o terreno. As posições a seguir são da imagem inteira. Caminhos em ocre: Estrada. Elementos: Poço (73.438% da largura, 81.25% da altura); Mesa (17.188% da largura, 81.25% da altura). Obstáculos sólidos: Rochedo (87.5% da largura, 12.5% da altura). Cômodos em bege, vistos sem telhado: Estábulo (31.25% da largura, 81.25% da altura). Sem grade, letras, legendas, símbolos, portas secretas visíveis, criaturas ou perspectiva."
        `)
    })
})
