import type { WindowEdge, WindowRect, WindowSize } from "@/components/ui/glass-window-bounds"
import type { Panel } from "./preferences"

/** Altura do vídeo recolhido e da barra do painel, com o ponteiro e com o dedo (alvos de 44 px). */
export const SMALL_HEIGHT = 38,
    SMALL_TOUCH_HEIGHT = 48,
    BAR_HEIGHT = 28,
    BAR_TOUCH_HEIGHT = 44
/** Largura do vídeo sem escolha da pessoa e a menor em que ele ainda é legível. */
export const TILE = 184,
    MIN_TILE = 128,
    MIN_TOUCH_TILE = 176
/** Largura do recolhido na linha, onde ele não acompanha a coluna. */
const SMALL_WIDTH = 160,
    SMALL_TOUCH_WIDTH = 184
export const GAP = 6,
    PADDING = 6
/** Borda do cartão, dos dois lados. */
const BORDER = 2
/** Faixa da barra de rolagem, no lado oposto ao da lista. */
const SCROLL = 8
const COLLAPSED_WIDTH = 148,
    COLLAPSED_TOUCH_WIDTH = 184
/** Distância da borda em que o painel gruda. */
export const SNAP = 16

/** Quantos vídeos abertos e recolhidos o painel tem. */
export type Shape = { big: number; small: number; touch: boolean }
export type Frame = WindowSize & { tile: number; item: { big: WindowSize; small: WindowSize }; overflow: boolean }

export const tileHeight = (width: number) => Math.round((width * 9) / 16)
/** Tela em que os vídeos começam recolhidos. */
export const isCompact = ({ width, height }: WindowSize) => width < 660 || height < 300
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

/** Medidas que mudam com o dedo, e o que a moldura ocupa além dos cartões. */
const sizes = (touch: boolean) => ({
    low: touch ? SMALL_TOUCH_HEIGHT : SMALL_HEIGHT,
    row: touch ? SMALL_TOUCH_WIDTH : SMALL_WIDTH,
    least: touch ? MIN_TOUCH_TILE : MIN_TILE,
    width: BORDER + 2 * PADDING,
    height: BORDER + (touch ? BAR_TOUCH_HEIGHT : BAR_HEIGHT) + 2 * PADDING,
})
/** Largura do vídeo com que o painel ocupa exatamente a medida, em cada eixo. */
function tileFor({ big, small, touch }: Shape, { orientation }: Panel, size: WindowSize) {
    const { low, row, width, height } = sizes(touch),
        gaps = Math.max(0, big + small - 1) * GAP
    return orientation === "vertical"
        ? { width: size.width - width, height: ((size.height - height - gaps - small * low) * 16) / 9 / big }
        : { width: (size.width - width - gaps - small * row) / big, height: ((size.height - height) * 16) / 9 }
}

/**
 * Tamanho do painel na área livre. `tile` é a única medida escolhida: todos os vídeos têm a mesma largura, em 16:9. Sem escolha, ela
 * encolhe até o mínimo legível para caberem todos. Depois disso a lista rola.
 */
export function measurePanel(shape: Shape, panel: Panel, area: WindowSize): Frame {
    const { big, small, touch } = shape,
        { low, row, least, width, height } = sizes(touch),
        vertical = panel.orientation === "vertical"
    if (panel.collapsed) {
        const none = { width: 0, height: 0 }
        return {
            width: Math.min(area.width, touch ? COLLAPSED_TOUCH_WIDTH : COLLAPSED_WIDTH),
            height: height - 2 * PADDING,
            tile: 0,
            item: { big: none, small: none },
            overflow: false,
        }
    }
    // Ao menos um vídeo inteiro cabe na área, mesmo que a lista role.
    const one = tileFor({ big: 1, small: 0, touch }, panel, {
            width: area.width - (vertical ? SCROLL : 0),
            height: area.height - (vertical ? 0 : SCROLL),
        }),
        most = Math.max(1, Math.min(one.width, one.height))
    const fit = big ? tileFor(shape, panel, area)[vertical ? "height" : "width"] : TILE
    const tile = Math.floor(Math.min(most, Math.max(least, panel.tile ?? Math.min(fit, TILE))))
    const item = {
        big: { width: tile, height: tileHeight(tile) },
        small: { width: vertical ? tile : Math.min(row, Math.max(1, area.width - width)), height: low },
    }
    const length = Math.max(0, big + small - 1) * GAP + (vertical ? big * item.big.height + small * low : big * tile + small * item.small.width)
    if (vertical) {
        const overflow = length + height > area.height
        return {
            tile,
            item,
            overflow,
            width: Math.min(area.width, tile + width + (overflow ? SCROLL : 0)),
            height: overflow ? area.height : length + height,
        }
    }
    const overflow = length + width > area.width
    return {
        tile,
        item,
        overflow,
        width: overflow ? area.width : length + width,
        height: Math.min(area.height, (big ? item.big.height : low) + height + (overflow ? SCROLL : 0)),
    }
}
/** Lugar de cada cartão na lista, na ordem de exibição, e o tamanho do conteúdo que rola. As folgas em volta já entram. */
export function placeCards(small: boolean[], { item }: Frame, orientation: Panel["orientation"]) {
    const vertical = orientation === "vertical"
    let at = PADDING
    const cards = small.map((low): WindowRect => {
        const size = low ? item.small : item.big,
            card = { x: vertical ? PADDING : at, y: vertical ? at : PADDING, ...size }
        at += (vertical ? size.height : size.width) + GAP
        return card
    })
    const across = Math.max(0, ...cards.map((card) => (vertical ? card.width : card.height))) + 2 * PADDING,
        along = at - GAP + PADDING
    return { cards, width: vertical ? across : along, height: vertical ? along : across }
}

/** Onde o painel aparece. A posição guardada não muda quando a área encolhe: ele volta ao lugar quando o espaço volta. */
export function placePanel(panel: Panel, size: WindowSize, area: WindowSize): WindowRect {
    const right = Math.max(0, area.width - size.width),
        bottom = Math.max(0, area.height - size.height)
    return {
        x: panel.dockX === "right" ? right : panel.dockX === "left" ? 0 : clamp(panel.x, 0, right),
        y: panel.dockY === "bottom" ? bottom : panel.dockY === "top" ? 0 : clamp(panel.y, 0, bottom),
        width: size.width,
        height: size.height,
    }
}

/** Borda mais próxima dentro da distância. Sem folga no eixo, as duas estão encostadas: vale a de antes. */
function dock<Side>(start: number, slack: number, near: number, [first, last]: [Side, Side], before: Side | undefined) {
    if (slack < 1) return before
    if (Math.min(start, slack - start) > near) return undefined
    return start <= slack - start ? first : last
}
function settle(panel: Panel, rect: WindowRect, area: WindowSize, near: number): Panel {
    const next = {
        ...panel,
        dockX: dock(rect.x, area.width - rect.width, near, ["left", "right"], panel.dockX),
        dockY: dock(rect.y, area.height - rect.height, near, ["top", "bottom"], panel.dockY),
    }
    const { x, y } = placePanel({ ...next, x: rect.x, y: rect.y }, rect, area)
    return { ...next, x, y }
}
/** Painel solto no retângulo do gesto, que já vem limitado à área: perto da borda ele gruda, e longe dela se solta. */
export const movePanel = (panel: Panel, rect: WindowRect, area: WindowSize) => settle(panel, rect, area, SNAP)

/**
 * Redimensiona pela borda ou pelo canto. `from` é o painel no início do gesto e `to` o retângulo pedido pelo ponteiro. A largura do vídeo
 * segue o eixo que mais variou, e a borda oposta à arrastada fica parada.
 */
export function resizePanel(shape: Shape, panel: Panel, from: { rect: WindowRect; tile: number }, to: WindowRect, edge: WindowEdge, area: WindowSize): Panel {
    if (!shape.big) return panel
    const { rect, tile: before } = from,
        vertical = panel.orientation === "vertical",
        horizontally = /[ew]/.test(edge),
        vertically = /[ns]/.test(edge)
    const dx = to.width - rect.width,
        dy = to.height - rect.height
    const byWidth = dx / (vertical ? 1 : shape.big),
        byHeight = (dy * 16) / 9 / (vertical ? shape.big : 1)
    const wider = horizontally && (!vertically || Math.abs(dx) / rect.width >= Math.abs(dy) / rect.height)
    // Espaço da borda parada até o fim da área: o painel cresce só para o lado arrastado.
    const room = {
        width: edge.includes("w") ? rect.x + rect.width : area.width - rect.x,
        height: edge.includes("n") ? rect.y + rect.height : area.height - rect.y,
    }
    const limit = tileFor(shape, panel, room),
        most = Math.max(before, Math.min(horizontally ? limit.width : Infinity, vertically ? limit.height : Infinity))
    const least = Math.min(before, sizes(shape.touch).least)
    const tile = Math.round(clamp(before + (wider ? byWidth : byHeight), least, most))
    const size = measurePanel(shape, { ...panel, tile }, area)
    const x = edge.includes("w") || (!horizontally && panel.dockX === "right") ? rect.x + rect.width - size.width : rect.x,
        y = edge.includes("n") || (!vertically && panel.dockY === "bottom") ? rect.y + rect.height - size.height : rect.y
    const next = {
        x: clamp(x, 0, Math.max(0, area.width - size.width)),
        y: clamp(y, 0, Math.max(0, area.height - size.height)),
        width: size.width,
        height: size.height,
    }
    // Encostar de novo exige chegar à borda: grudar no meio do gesto moveria a borda parada.
    return settle({ ...panel, tile: size.tile }, next, area, 1)
}

/** Ordem de exibição: a guardada primeiro e quem é novo no fim. */
export const arrangeOrder = (ids: string[], saved: string[]) => [...new Set([...saved.filter((id) => ids.includes(id)), ...ids])]
/** Leva uma pessoa a outra posição entre as presentes. Quem saiu da chamada mantém a vaga dele na ordem guardada. */
export function moveInOrder(ids: string[], saved: string[], id: string, index: number) {
    const shown = arrangeOrder(ids, saved)
    if (!shown.includes(id)) return saved
    const next = shown.filter((other) => other !== id)
    next.splice(clamp(index, 0, next.length), 0, id)
    return [...new Set([...saved, ...ids])].map((slot) => (ids.includes(slot) ? next.shift()! : slot))
}
