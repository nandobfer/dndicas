import type { PlanBox } from "./layout"

/** Enquadramentos do mapa (DND-126): contas puras, sem saber do React Flow. */
export interface PlanViewport {
    x: number
    y: number
    zoom: number
}
export interface PlanFrame {
    width: number
    height: number
    /** Faixa à direita coberta pelo painel de detalhes. */
    right: number
}

export const PLAN_ZOOM = { min: 0.04, max: 1.6 } as const
const PADDING = 32
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** Mostra a caixa no maior zoom que a faixa permite. Se ela não couber, fica alinhada pelo começo, onde está o título. */
export function frameBox(box: PlanBox, frame: PlanFrame, range: { min: number; max: number }): PlanViewport {
    const width = Math.max(1, frame.width - frame.right)
    const fit = Math.min((width - PADDING * 2) / Math.max(1, box.width), (frame.height - PADDING * 2) / Math.max(1, box.height))
    const zoom = clamp(fit, range.min, range.max)
    const start = (position: number, size: number, room: number) => (size * zoom <= room - PADDING ? (room - size * zoom) / 2 : PADDING) - position * zoom
    return { x: start(box.x, box.width, width), y: start(box.y, box.height, frame.height), zoom }
}

/** O layout mudou: a câmera acompanha a caixa para ela continuar no mesmo ponto da tela. */
export const followBox = (viewport: PlanViewport, before: PlanBox, after: PlanBox): PlanViewport => ({ ...viewport, x: viewport.x + (before.x - after.x) * viewport.zoom, y: viewport.y + (before.y - after.y) * viewport.zoom })

/** O menor passeio que traz a caixa para dentro da tela; o mesmo objeto se ela já está. */
export function revealBox(viewport: PlanViewport, box: PlanBox, frame: PlanFrame): PlanViewport {
    const shift = (position: number, size: number, offset: number, room: number) => {
        const start = position * viewport.zoom + offset
        const end = start + Math.min(size * viewport.zoom, room - PADDING * 2)
        if (start < PADDING) return PADDING - start
        return end > room - PADDING ? room - PADDING - end : 0
    }
    const x = shift(box.x, box.width, viewport.x, Math.max(1, frame.width - frame.right))
    const y = shift(box.y, box.height, viewport.y, frame.height)
    return x || y ? { ...viewport, x: viewport.x + x, y: viewport.y + y } : viewport
}
