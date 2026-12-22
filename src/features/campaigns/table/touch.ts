import { add, type Camera, type Point } from "../maps/geometry"

/** Toque curto ou arraste do dedo. Mouse e caneta não têm intenção e seguem o caminho direto. */
export type Intent = "tap" | "drag"
/** Evento entregue às ferramentas, com Shift e Ctrl já somados aos botões Livre e Múltipla. */
export type ToolEvent = Pick<PointerEvent, "type" | "pointerId" | "shiftKey" | "ctrlKey" | "metaKey"> & { intent?: Intent }
export type Modifiers = { free: boolean; multiple: boolean }

/** Distância, em pixels de tela, que transforma o toque em arraste. */
export const TOUCH_SLOP = 8
/** Tempo parado que abre o menu de contexto. */
export const HOLD_MS = 500
/** Tempo parado que começa o apontamento ao vivo. */
export const DWELL_MS = 120
/** Alcance do dedo em alças, desenhos e portas: metade do alvo mínimo de 44 px. */
export const TOUCH_REACH = 22

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
export const dragged = (start: Point, p: Point) => distance(start, p) >= TOUCH_SLOP

/** Alça sob o dedo: dentro do alcance e mais perto dela do que do centro do item, para o arraste do item não virar ajuste. */
export const onHandle = (handle: Point, center: Point, p: Point, zoom: number) =>
    distance(handle, p) * zoom <= TOUCH_REACH && distance(handle, p) < distance(center, p)

/** Câmera da pinça: o ponto do mundo sob o centro dos dedos acompanha o centro e a escala acompanha a distância. */
export type Pinch = { start: Point; span: number }
export function pinchOf(a: Point, b: Point): Pinch {
    return { start: add(a, add(b, a, -1), 0.5), span: Math.max(1, distance(a, b)) }
}
export const pan = (camera: Camera, start: Point, p: Point): Camera => ({ ...camera, ...add(camera, add(p, start, -1)) })

/** Rascunho feito ponto a ponto no toque: os botões da faixa de modo no lugar de F, Backspace, Enter e Esc. */
export type Draft = {
    points: number
    /** Há um dedo levando a ponta, que ainda não virou ponto. */
    floating: boolean
    /** Já tem pontos para concluir. */
    ready: boolean
    add?: () => void
    undo: () => void
    finish: () => void
    cancel: () => void
}
