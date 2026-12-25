/**
 * Escala da ficha na janela da mesa (DND-165). A ficha é sempre montada na largura de referência, a que teria com a janela maximizada
 * nesta tela, e só o desenho encolhe. Regras: `aicontext/modules/campaign-combat.md`.
 */

/** Largura útil com que a página da ficha entra em desktop: 1024 px menos as margens. Abaixo dela as colunas seriam esmagadas. */
export const SHEET_MIN_REFERENCE = 976
export const SHEET_ZOOM_MIN = 0.25
export const SHEET_ZOOM_MAX = 2
export const SHEET_ZOOM_STEP = 0.1

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)
/** As medidas do navegador vêm arredondadas: 1 px de diferença não é outra largura. */
const near = (a: number, b: number) => Math.abs(a - b) <= 1

export type SheetWidths = {
    /** Largura da janela maximizada nesta tela. */
    area: number
    /** Largura atual da janela. */
    frame: number
    /** Largura útil da ficha, sem margens nem barra de rolagem. */
    view: number
}

/** Largura útil que a ficha teria com a janela maximizada. */
export const sheetReference = ({ area, frame, view }: SheetWidths) => Math.max(SHEET_MIN_REFERENCE, area - (frame - view))
export const fitScale = (view: number, reference: number) => (near(view, reference) ? 1 : Math.min(1, view / reference))
/** Trecho da ficha que está em uma posição do contêiner, em px da ficha sem escala. */
export const contentAt = (position: number, start: number, scale: number) => (position - start) / scale

export type SheetZoom = { scale: number; manual: boolean }

/** Escala de uma janela aberta. Fica fora do React: mudar a escala não renderiza a ficha de novo. */
export class SheetScale {
    reference = SHEET_MIN_REFERENCE
    private fit = 1
    private zoom: SheetZoom = { scale: 1, manual: false }
    private readonly listeners = new Set<() => void>()

    readonly subscribe = (listener: () => void) => {
        this.listeners.add(listener)
        return () => void this.listeners.delete(listener)
    }
    readonly current = () => this.zoom

    private change(scale: number, manual: boolean) {
        if (scale === this.zoom.scale && manual === this.zoom.manual) return
        this.zoom = { scale, manual }
        this.listeners.forEach((notify) => notify())
    }
    /** Novas larguras. Sem largura (janela minimizada ou oculta), vale a última escala. O zoom manual não muda. */
    measure(widths: SheetWidths) {
        if (widths.view <= 0 || widths.frame <= 0) return false
        const reference = sheetReference(widths)
        if (!near(reference, this.reference)) this.reference = reference
        this.fit = fitScale(widths.view, this.reference)
        if (!this.zoom.manual) this.change(this.fit, false)
        return true
    }
    zoomTo(scale: number) {
        // Uma janela estreita em tela larga já abre abaixo do mínimo: o zoom não a amplia sozinho.
        this.change(clamp(scale, Math.min(SHEET_ZOOM_MIN, this.fit), SHEET_ZOOM_MAX), true)
    }
    step(direction: 1 | -1) {
        this.zoomTo((Math.round(this.zoom.scale * 100) + direction * SHEET_ZOOM_STEP * 100) / 100)
    }
    /** Volta a acompanhar a janela. */
    follow() {
        this.change(this.fit, false)
    }
}
