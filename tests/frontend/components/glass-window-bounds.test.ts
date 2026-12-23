import { describe, expect, it } from "vitest"
import {
    clampWindowPosition,
    getHeaderBottom,
    getMaxWindowHeight,
    getWindowArea,
    resizeWindow,
    type WindowEdge,
} from "@/components/ui/glass-window-bounds"

const area = getWindowArea({ viewportWidth: 1280, viewportHeight: 768, headerBottom: 64 })
const size = { width: 400, height: 300 }

describe("getWindowArea", () => {
    it("vai do fim do header até a parte de baixo da tela", () => {
        expect(area).toEqual({ left: 0, top: 64, right: 1280, bottom: 768 })
    })

    it("sem header ocupa a tela inteira, sem reservar os 64 px dele", () => {
        expect(getWindowArea({ viewportWidth: 1280, viewportHeight: 768, headerBottom: 0 })).toEqual({ left: 0, top: 0, right: 1280, bottom: 768 })
    })

    it("desconta a área segura do aparelho e usa o maior entre ela e o header", () => {
        const tela = { viewportWidth: 1280, viewportHeight: 768, safeTop: 30, safeBottom: 20 }
        expect(getWindowArea({ ...tela, headerBottom: 0 })).toMatchObject({ top: 30, bottom: 748 })
        expect(getWindowArea({ ...tela, headerBottom: 94 })).toMatchObject({ top: 94, bottom: 748 })
    })
})

describe("clampWindowPosition", () => {
    it("mantém a posição dentro da área e aceita as quatro bordas exatas", () => {
        for (const position of [{ x: 300, y: 200 }, { x: 0, y: 64 }, { x: 880, y: 64 }, { x: 0, y: 468 }, { x: 880, y: 468 }]) {
            expect(clampWindowPosition(position, size, area)).toEqual(position)
        }
    })

    it("traz a janela inteira de volta nos dois eixos", () => {
        expect(clampWindowPosition({ x: -40, y: 0 }, size, area)).toEqual({ x: 0, y: 64 })
        expect(clampWindowPosition({ x: 5000, y: 5000 }, size, area)).toEqual({ x: 880, y: 468 })
    })

    it("maior que a área, fica no canto superior esquerdo", () => {
        expect(clampWindowPosition({ x: 500, y: 500 }, { width: 2000, height: 900 }, area)).toEqual({ x: 0, y: 64 })
    })

    it("trata valor inválido como o começo da área", () => {
        expect(clampWindowPosition({ x: Number.NaN, y: Number.NaN }, size, area)).toEqual({ x: 0, y: 64 })
    })
})

describe("resizeWindow", () => {
    const rect = { x: 300, y: 200, width: 400, height: 300 }
    const min = { width: 150, height: 100 }
    const resize = (edge: WindowEdge, dx: number, dy: number, over = {}) => resizeWindow({ rect, edge, dx, dy, min, area, ...over })

    it.each<[WindowEdge, object]>([
        ["n", { x: 300, y: 220, width: 400, height: 280 }],
        ["s", { x: 300, y: 200, width: 400, height: 320 }],
        ["e", { x: 300, y: 200, width: 410, height: 300 }],
        ["w", { x: 310, y: 200, width: 390, height: 300 }],
        ["ne", { x: 300, y: 220, width: 410, height: 280 }],
        ["nw", { x: 310, y: 220, width: 390, height: 280 }],
        ["se", { x: 300, y: 200, width: 410, height: 320 }],
        ["sw", { x: 310, y: 200, width: 390, height: 320 }],
    ])("%s move só a própria borda", (edge, expected) => {
        expect(resize(edge, 10, 20)).toEqual(expected)
    })

    it("para na borda da área sem mover a borda oposta", () => {
        expect(resize("nw", -5000, -5000)).toEqual({ x: 0, y: 64, width: 700, height: 436 })
        expect(resize("se", 5000, 5000)).toEqual({ x: 300, y: 200, width: 980, height: 568 })
    })

    it("para no tamanho mínimo sem empurrar a borda oposta", () => {
        expect(resize("nw", 5000, 5000)).toEqual({ x: 550, y: 400, width: 150, height: 100 })
        expect(resize("se", -5000, -5000)).toEqual({ x: 300, y: 200, width: 150, height: 100 })
    })

    it("com o mínimo maior que a tela, vale o tamanho da área", () => {
        const cheia = { rect: { x: 0, y: 64, width: 1280, height: 704 }, min: { width: 2000, height: 2000 } }
        expect(resize("nw", 100, 100, cheia)).toEqual(cheia.rect)
        expect(resize("se", -100, -100, cheia)).toEqual(cheia.rect)
    })
})

describe("getHeaderBottom", () => {
    const page = (bottom: number) => ({
        querySelector: (selector: string) => (selector === "[data-app-header]" ? { getBoundingClientRect: () => ({ bottom }) } : null),
    }) as unknown as Document

    it("é 0 fora do navegador, sem header ou com ele oculto", () => {
        expect(getHeaderBottom(undefined)).toBe(0)
        expect(getHeaderBottom({ querySelector: () => null } as unknown as Document)).toBe(0)
        expect(getHeaderBottom(page(0))).toBe(0)
    })

    it("usa o fim medido do header", () => {
        expect(getHeaderBottom(page(72))).toBe(72)
    })
})

describe("getMaxWindowHeight", () => {
    it("limita a altura à área útil", () => {
        expect(getMaxWindowHeight(64)).toBe("calc(100dvh - 64px - var(--safe-bottom))")
    })
})
