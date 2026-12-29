import { describe, expect, it } from "vitest"
import { inSight, placeRollSet, type Box } from "@/features/campaign-shared/utils/roll-set-position"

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
            expect(side).toMatchObject({ top: 300, height: 24 * scale, size: 24 * scale })
            expect(side.wrapped).toBeUndefined()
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
        expect(places[side]).toMatchObject({ ...place, width: 24, height: 24, size: 24 })
        expect(places[side].wrapped).toBeDefined()
        expect(places[side === "left" ? "right" : "left"]).toMatchObject({ top: center.top, width: 26 })
        expect(overlaps(places.left, center) || overlaps(places.right, center) || overlaps(places.left, places.right)).toBe(false)
    })

    it("respeita a camada que não começa no canto da tela", () => {
        const { left, right } = placeRollSet(at(60, 100), { left: 50, top: 80, width: 300, height: 400 })
        expect(left).toMatchObject({ left: 50, top: 124, wrapped: "below" })
        expect(right.wrapped).toBeUndefined()
    })

    describe("dado cortado pela borda da área rolável", () => {
        const view: Box = { left: 200, top: 150, width: 400, height: 300 }
        const right = (box: Box) => box.left + box.width,
            bottom = (box: Box) => box.top + box.height
        it.each([
            ["em cima", at(400, 136)],
            ["embaixo", at(400, 440)],
            ["à esquerda", at(186, 300)],
            ["à direita", at(590, 300)],
            ["no canto superior esquerdo", at(186, 136)],
            ["no canto superior direito", at(590, 136)],
            ["no canto inferior esquerdo", at(186, 440)],
            ["no canto inferior direito", at(590, 440)],
        ])("%s, os dois botões ficam na parte visível, junto do pedaço que aparece", (_, center) => {
            expect(inSight(center, view)).toBe(true)
            const places = placeRollSet(center, bounds, view)
            const seen = { left: Math.max(center.left, view.left), top: Math.max(center.top, view.top) }
            const shown: Box = { ...seen, width: Math.min(right(center), right(view)) - seen.left, height: Math.min(bottom(center), bottom(view)) - seen.top }
            const buttons = (["left", "right"] as const).map((side): Box => {
                const { size, wrapped, ...area } = places[side]
                expect(overlaps(area, center)).toBe(false)
                // O ponteiro passa do pedaço visível para a área sem sair do conjunto.
                expect(overlaps(area, { left: shown.left - 1, top: shown.top - 1, width: shown.width + 2, height: shown.height + 2 })).toBe(true)
                const button = { left: side === "left" ? area.left : right(area) - size, top: wrapped === "below" ? bottom(area) - size : area.top, width: size, height: size }
                expect(button.left).toBeGreaterThanOrEqual(view.left)
                expect(button.top).toBeGreaterThanOrEqual(view.top)
                expect(right(button)).toBeLessThanOrEqual(right(view))
                expect(bottom(button)).toBeLessThanOrEqual(bottom(view))
                return button
            })
            expect(overlaps(buttons[0], buttons[1])).toBe(false)
        })

        it("fora da parte visível, inclusive só encostado nela, não há onde abrir", () => {
            expect(inSight(at(400, 126), view)).toBe(false)
            expect(inSight(at(400, 460), view)).toBe(false)
            expect(inSight(at(170, 300), view)).toBe(false)
        })
    })
})
