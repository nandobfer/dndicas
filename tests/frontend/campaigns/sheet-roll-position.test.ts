import { describe, expect, it } from "vitest"
import { placeRollSet, type Box } from "@/features/campaign-shared/utils/roll-set-position"

const bounds: Box = { left: 0, top: 0, width: 1000, height: 700 }
const at = (left: number, top: number, size = 24): Box => ({ left, top, width: size, height: size })
const overlaps = (a: Box, b: Box) => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height

describe("lugar dos botões de desvantagem e vantagem", () => {
    it.each([0.25, 0.62, 1, 2])("em %d de zoom, encostam no dado e guardam a proporção", (scale) => {
        const center = at(400, 300, 24 * scale)
        const { left, right } = placeRollSet(center, bounds)
        expect(left.left + left.width).toBeCloseTo(center.left)
        expect(right.left).toBeCloseTo(center.left + center.width)
        for (const side of [left, right]) {
            expect(side).toMatchObject({ top: 300, height: 24 * scale, wrapped: false })
            // O que passa do tamanho do dado é o espaço entre os botões.
            expect(side.width).toBeCloseTo(26 * scale)
        }
        expect(center).toEqual(at(400, 300, 24 * scale))
    })

    it.each([
        ["esquerda", at(4, 300), "left", { left: 0, top: 324 }],
        ["direita", at(972, 300), "right", { left: 976, top: 324 }],
        ["canto inferior esquerdo", at(4, 676), "left", { left: 0, top: 652 }],
        ["canto inferior direito", at(972, 676), "right", { left: 976, top: 652 }],
    ] as const)("na borda (%s), só o lado sem espaço muda de linha", (_, center, side, place) => {
        const places = placeRollSet(center, bounds)
        expect(places[side]).toMatchObject({ ...place, width: 24, height: 24, wrapped: true })
        expect(places[side === "left" ? "right" : "left"]).toMatchObject({ top: center.top, wrapped: false })
        expect(overlaps(places.left, center) || overlaps(places.right, center) || overlaps(places.left, places.right)).toBe(false)
    })

    it("respeita a camada que não começa no canto da tela", () => {
        const { left, right } = placeRollSet(at(60, 100), { left: 50, top: 80, width: 300, height: 400 })
        expect(left).toMatchObject({ left: 50, top: 124, wrapped: true })
        expect(right.wrapped).toBe(false)
    })
})
