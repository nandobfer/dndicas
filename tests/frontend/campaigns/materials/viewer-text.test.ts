import { describe, expect, it } from "vitest"
import { splitRanges } from "@/features/campaigns/components/preparation/materials/viewer/Highlighted"
import { matchBoxes } from "@/features/campaigns/components/preparation/materials/viewer/PdfPage"
import { parsePreparation, preparationHref } from "@/features/campaigns/world/links"

const ID = "00000000-0000-4000-8000-000000000001"

describe("destaques", () => {
    it("corta nos destaques, inclusive sobrepostos e fora do pedaço", () => {
        expect(splitRanges("a torre caiu", [{ start: 2, end: 7 }])).toEqual(["a ", "torre", " caiu"])
        expect(splitRanges("a torre caiu", [{ start: 2, end: 7 }, { start: 4, end: 9 }])).toEqual(["a ", "torre", "", " c", "aiu"])
        expect(splitRanges("caiu", [{ start: 2, end: 10 }, { start: 90, end: 95 }], 8)).toEqual(["", "ca", "iu"])
        expect(splitRanges("nada", [])).toEqual(["nada"])
    })

    it("no PDF, marca só o pedaço do item de texto, inclusive em frase de duas linhas", () => {
        const item = (str: string, x: number, y: number, hasEOL = false) => ({ str, transform: [10, 0, 0, 10, x, y], width: str.length * 10, height: 10, hasEOL })
        const page = { width: 200, height: 100, toViewport: (x: number, y: number) => [x, 100 - y] }
        const boxes = matchBoxes([item("O barão", 0, 80, true), item("Aldous chegou", 0, 60)], "barao aldous", page)
        expect(boxes.map(({ left, width }) => [left, width])).toEqual([[10, 25], [0, 30]])
        expect(boxes[0]!.top).toBeCloseTo(10)
        expect(matchBoxes([item("nada", 0, 0)], "torre", page)).toEqual([])
    })
})

describe("posição na URL", () => {
    it("vai e volta, e um material sem área abre os Materiais", () => {
        const href = preparationHref("c1", { area: "materiais", material: ID, version: 2, place: "12:3-9", term: "torre" })
        expect(parsePreparation(new URL(href, "https://x.test").searchParams)).toMatchObject({ area: "materiais", material: ID, version: 2, place: "12:3-9", term: "torre" })
        expect(parsePreparation(new URLSearchParams(`material=${ID}`)).area).toBe("materiais")
    })
    it("ignora o que não vale", () => {
        expect(parsePreparation(new URLSearchParams("area=materiais&material=x&versao=2&local=3"))).toMatchObject({ material: null, version: null, place: null })
        expect(parsePreparation(new URLSearchParams(`material=${ID}&versao=0&local=abc`))).toMatchObject({ version: null, place: null })
    })
})
