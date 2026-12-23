import type { CampaignLine } from "./line"
import { LANE } from "./line-view"

/** Câmera da Linha (DND-149): contas puras. O zoom age só na horizontal; a distância entre as faixas é sempre a mesma na tela. */
export interface LineViewport {
    /** Onde a primeira casa e o topo do desenho ficam na tela. */
    x: number
    y: number
    /** Pixels por casa. */
    scale: number
}
export interface LineFrame {
    width: number
    height: number
    /** Faixa à direita coberta pelo painel de detalhes. */
    right: number
}
export interface LineExtent {
    /** Em casas. */
    width: number
    /** Em pixels. */
    height: number
}

export const LINE_PAD = 56
export const CHAPTER_ROW = 26
const HEAD = 52
const FOOT = 64
/** Altura do eixo da primeira faixa no desenho: acima dela ficam os títulos dos capítulos. */
export const lineTop = (line: Pick<CampaignLine, "rows">) => HEAD + line.rows * CHAPTER_ROW
export const lineExtent = (line: Pick<CampaignLine, "width" | "lanes" | "rows">): LineExtent => ({ width: line.width, height: lineTop(line) + line.lanes * LANE + FOOT })
/** Onde um item está no desenho: casa na horizontal, pixels na vertical. */
export function linePlace(line: CampaignLine, id: string | null): { x: number; y: number } | null {
    const point = id ? line.points.get(line.pointOf(id) ?? "") : undefined
    return point ? { x: point.x, y: lineTop(line) + point.lane * LANE } : null
}
const FIT_MAX = 28
const SCALE_MAX = 96
export const LINE_STEP = 1.5
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const roomOf = (frame: LineFrame) => Math.max(1, frame.width - frame.right)

const fitScale = (extent: LineExtent, frame: LineFrame) => Math.min(FIT_MAX, Math.max(1, roomOf(frame) - LINE_PAD * 2) / Math.max(1, extent.width))
/** Da campanha inteira na tela até um acontecimento por palmo. */
export const lineRange = (extent: LineExtent, frame: LineFrame) => ({ min: fitScale(extent, frame), max: SCALE_MAX })

/** A linha não sai da tela: sem folga para nenhum lado além da margem. O painel abre espaço à direita, mas não empurra ninguém. */
export function clampLine(view: LineViewport, extent: LineExtent, frame: LineFrame): LineViewport {
    const { min, max } = lineRange(extent, frame)
    const scale = clamp(view.scale, min, max)
    const size = extent.width * scale
    const low = Math.min(LINE_PAD, roomOf(frame) - LINE_PAD - size)
    const high = Math.max(LINE_PAD, frame.width - LINE_PAD - size)
    return { x: clamp(view.x, low, high), y: extent.height <= frame.height ? (frame.height - extent.height) / 2 : clamp(view.y, frame.height - extent.height, 0), scale }
}

export function fitLine(extent: LineExtent, frame: LineFrame): LineViewport {
    const scale = fitScale(extent, frame)
    return clampLine({ x: (roomOf(frame) - extent.width * scale) / 2, y: (frame.height - extent.height) / 2, scale }, extent, frame)
}

/** Aproxima mantendo parado o que está em `at` (pixels a partir da esquerda). */
export function zoomLine(view: LineViewport, factor: number, at: number, extent: LineExtent, frame: LineFrame): LineViewport {
    const { min, max } = lineRange(extent, frame)
    const scale = clamp(view.scale * factor, min, max)
    return clampLine({ x: at - ((at - view.x) / view.scale) * scale, y: view.y, scale }, extent, frame)
}

/** O menor deslocamento que mostra o ponto com alguma folga; o mesmo objeto se ele já aparece. */
export function revealLine(view: LineViewport, point: { x: number; y: number }, extent: LineExtent, frame: LineFrame, room = LINE_PAD): LineViewport {
    const margin = Math.min(room, roomOf(frame) / 4)
    const [x, y] = [view.x + point.x * view.scale, view.y + point.y]
    const dx = clamp(x, margin, roomOf(frame) - margin) - x
    const dy = clamp(y, margin, Math.max(margin, frame.height - margin)) - y
    return Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 ? view : clampLine({ ...view, x: view.x + dx, y: view.y + dy }, extent, frame)
}

/** Aproxima até o trecho ocupar a tela, sem passar de `max`. */
export function frameLine(from: number, to: number, y: number, extent: LineExtent, frame: LineFrame, max = SCALE_MAX): LineViewport {
    const room = roomOf(frame)
    const { min } = lineRange(extent, frame)
    const scale = clamp((room - LINE_PAD * 2) / Math.max(1, to - from), min, Math.max(min, Math.min(max, SCALE_MAX)))
    return clampLine({ x: room / 2 - ((from + to) / 2) * scale, y: frame.height / 2 - y, scale }, extent, frame)
}

/** O tamanho da tela mudou: quem via a campanha inteira continua vendo; senão, o meio continua no meio. */
export function resizeLine(view: LineViewport, before: LineFrame, after: LineFrame, extent: LineExtent): LineViewport {
    if (view.scale <= fitScale(extent, before) * 1.001) return fitLine(extent, after)
    return clampLine({ ...view, x: view.x + (after.width - before.width) / 2, y: view.y + (after.height - before.height) / 2 }, extent, after)
}

/** O plano mudou: a câmera acompanha o primeiro dos itens citados que continua nele, ou o que estava mais perto do meio. */
export function followLine(view: LineViewport, before: CampaignLine, after: CampaignLine, frame: LineFrame, focus: readonly (string | null)[]): LineViewport {
    const middle = (roomOf(frame) / 2 - view.x) / view.scale
    const near = [...before.points.values()].sort((a, b) => Math.abs(a.x - middle) - Math.abs(b.x - middle)).map((point) => point.id)
    for (const id of [...focus, ...near]) {
        const [from, to] = [linePlace(before, id), linePlace(after, id)]
        if (from && to) return clampLine({ ...view, x: view.x + (from.x - to.x) * view.scale, y: view.y + from.y - to.y }, lineExtent(after), frame)
    }
    return fitLine(lineExtent(after), frame)
}

/** Um quadro da animação: o ponto que os dois enquadramentos têm em comum fica parado enquanto o zoom muda. */
export function tweenLine(from: LineViewport, to: LineViewport, progress: number): LineViewport {
    if (progress >= 1) return to
    const eased = 1 - (1 - progress) ** 3
    const scale = from.scale * (to.scale / from.scale) ** eased
    const share = Math.abs(to.scale - from.scale) < 1e-6 ? eased : (scale - from.scale) / (to.scale - from.scale)
    return { scale, x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * eased }
}
