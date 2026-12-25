import { describe, expect, it, vi } from "vitest"
import { SHEET_MIN_REFERENCE, SheetScale, contentAt, fitScale, sheetReference } from "@/features/campaigns/table/sheet-scale"

/** Margens e barra de rolagem da janela, em px. */
const CHROME = 40
const widths = (area: number, frame: number) => ({ area, frame, view: frame - CHROME })
const at = (area: number, frame: number) => {
    const scale = new SheetScale()
    scale.measure(widths(area, frame))
    return scale
}

describe("escala automática", () => {
    it("a referência é a largura útil da janela maximizada nesta tela", () => {
        expect(sheetReference(widths(1920, 1200))).toBe(1880)
        expect(sheetReference(widths(1920, 1920))).toBe(1880)
        expect(sheetReference(widths(1440, 1200))).toBe(1400)
    })
    it("maximizada fica a 100% e com metade da largura útil, a 50%", () => {
        expect(at(1920, 1920).current()).toEqual({ scale: 1, manual: false })
        expect(at(1920, 940 + CHROME).current().scale).toBeCloseTo(0.5)
        expect(at(1920, 1200).current().scale).toBeCloseTo(0.617, 3)
        expect(at(1440, 1200).current().scale).toBeCloseTo(0.829, 3)
    })
    it("em tela pequena a referência para em 976 px e a ficha inteira cabe na largura", () => {
        const phone = at(390, 374)
        expect(phone.reference).toBe(SHEET_MIN_REFERENCE)
        expect(phone.current().scale * phone.reference).toBeCloseTo(334)
    })
    it("nunca passa de 100%, e 1 px de arredondamento não tira a ficha de 100%", () => {
        expect(fitScale(2000, 976)).toBe(1)
        expect(fitScale(1879, 1880)).toBe(1)
    })
    it("outra tela muda a referência; 1 px de arredondamento, não", () => {
        const scale = at(1920, 1200)
        scale.measure({ area: 1920, frame: 1200, view: 1161 })
        expect(scale.reference).toBe(1880)
        scale.measure(widths(1440, 1200))
        expect(scale.reference).toBe(1400)
    })
    it("sem largura, mantém a última escala", () => {
        const scale = at(1920, 1200),
            before = scale.current()
        expect(scale.measure({ area: 1920, frame: 0, view: 0 })).toBe(false)
        expect(scale.current()).toBe(before)
    })
    it("só avisa quando a escala muda", () => {
        const scale = at(1920, 1200),
            changed = vi.fn()
        scale.subscribe(changed)
        scale.measure(widths(1920, 1200))
        expect(changed).not.toHaveBeenCalled()
        scale.measure(widths(1920, 1000))
        expect(changed).toHaveBeenCalledOnce()
    })
})

describe("zoom manual", () => {
    it("anda de 10 em 10 pontos, a partir do percentual mostrado", () => {
        const scale = at(1920, 1200)
        scale.step(1)
        expect(scale.current()).toEqual({ scale: 0.72, manual: true })
        scale.step(-1)
        expect(scale.current().scale).toBe(0.62)
    })
    it("fica entre 25% e 200%", () => {
        const scale = at(1920, 1920)
        scale.zoomTo(9)
        expect(scale.current().scale).toBe(2)
        scale.zoomTo(0.01)
        expect(scale.current().scale).toBe(0.25)
    })
    it("uma janela que já abre abaixo de 25% não é ampliada ao diminuir", () => {
        const scale = at(1920, 360),
            fit = scale.current().scale
        expect(fit).toBeLessThan(0.25)
        scale.step(-1)
        expect(scale.current().scale).toBe(fit)
    })
    it("não muda ao redimensionar, e ajustar volta a acompanhar a janela", () => {
        const scale = at(1920, 1200)
        scale.zoomTo(0.9)
        scale.measure(widths(1920, 980))
        expect(scale.current()).toEqual({ scale: 0.9, manual: true })
        scale.follow()
        expect(scale.current()).toEqual({ scale: 0.5, manual: false })
        scale.measure(widths(1920, 1920))
        expect(scale.current().scale).toBe(1)
    })
})

it("acha o trecho da ficha que está em uma posição da tela", () => {
    expect(contentAt(300, 100, 0.5)).toBe(400)
})
