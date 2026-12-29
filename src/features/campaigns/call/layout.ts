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
/** Menor barra com a alça e os dois botões inteiros. */
export const BAR_WIDTH = 80,
    BAR_TOUCH_WIDTH = 140
const COLLAPSED_WIDTH = 148,
    COLLAPSED_TOUCH_WIDTH = 184
/** Distância da borda em que o painel gruda. */
export const SNAP = 16
/** Largura da lista de pedidos de travessia, e o menor espaço em que ela ainda se lê. */
export const REQUESTS_WIDTH = 288
/** Altura que a lista mantém mesmo com menos área. O CSS usa este valor (`--requests-least`): acima ou abaixo da barra, ela só abre com mais que isso. */
export const REQUESTS_LEAST_HEIGHT = 64
const REQUESTS_MIN_WIDTH = 240,
    REQUESTS_LEAST_WIDTH = 130,
    REQUESTS_MIN_HEIGHT = 72,
    /** Lado do botão que substitui a lista. */
    REQUESTS_BUTTON = 44,
    REQUESTS_GAP = 8

/** Quantos vídeos abertos e recolhidos o painel tem. */
export type Shape = { big: number; small: number; touch: boolean }
export type Frame = WindowSize & { tile: number; item: { big: WindowSize; small: WindowSize }; overflow: boolean; beside: boolean }

export const tileHeight = (width: number) => Math.round((width * 9) / 16)
/** Tela em que os vídeos começam recolhidos. */
export const isCompact = ({ width, height }: WindowSize) => width < 660 || height < 300
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

/** Medidas que mudam com o dedo, e o que a moldura ocupa além dos cartões. `beside`: a barra fica ao lado da lista, e não acima. */
const sizes = (touch: boolean, beside = false) => {
    const bar = touch ? { width: BAR_TOUCH_WIDTH, height: BAR_TOUCH_HEIGHT } : { width: BAR_WIDTH, height: BAR_HEIGHT }
    return {
        bar,
        low: touch ? SMALL_TOUCH_HEIGHT : SMALL_HEIGHT,
        row: touch ? SMALL_TOUCH_WIDTH : SMALL_WIDTH,
        least: touch ? MIN_TOUCH_TILE : MIN_TILE,
        width: BORDER + 2 * PADDING + (beside ? bar.width : 0),
        height: BORDER + 2 * PADDING + (beside ? 0 : bar.height),
    }
}
/** Área baixa demais para um vídeo legível debaixo da barra (celular deitado): ela passa para o lado da lista. */
function isShort(touch: boolean, area: WindowSize) {
    const { least, height } = sizes(touch),
        { row, width } = sizes(touch, true)
    return area.height < height + tileHeight(least) && area.width >= width + row + SCROLL
}
/** Largura do vídeo com que o painel ocupa exatamente a medida, em cada eixo. */
function tileFor({ big, small, touch }: Shape, { orientation }: Panel, size: WindowSize, beside: boolean) {
    const { low, row, width, height } = sizes(touch, beside),
        gaps = Math.max(0, big + small - 1) * GAP
    return orientation === "vertical"
        ? { width: size.width - width, height: ((size.height - height - gaps - small * low) * 16) / 9 / big }
        : { width: (size.width - width - gaps - small * row) / big, height: ((size.height - height) * 16) / 9 }
}

/**
 * Tamanho do painel na área livre. `tile` é a única medida escolhida: todos os vídeos têm a mesma largura, em 16:9. Sem escolha, ela
 * encolhe até o mínimo legível para caberem todos. Depois disso a lista rola. A barra não encolhe com os vídeos: a alça e os botões sempre cabem.
 */
export function measurePanel(shape: Shape, panel: Panel, area: WindowSize): Frame {
    const { big, small, touch } = shape,
        beside = !panel.collapsed && isShort(touch, area),
        { bar, low, row, least, width, height } = sizes(touch, beside),
        vertical = panel.orientation === "vertical"
    if (panel.collapsed) {
        const none = { width: 0, height: 0 }
        return {
            width: Math.min(area.width, touch ? COLLAPSED_TOUCH_WIDTH : COLLAPSED_WIDTH),
            height: height - 2 * PADDING,
            tile: 0,
            item: { big: none, small: none },
            overflow: false,
            beside,
        }
    }
    // Ao menos um vídeo inteiro cabe na área, mesmo que a lista role.
    const room = { width: area.width - (vertical ? SCROLL : 0), height: area.height - (vertical ? 0 : SCROLL) },
        one = tileFor({ big: 1, small: 0, touch }, panel, room, beside),
        most = Math.max(1, big ? Math.min(one.width, one.height) : one.width)
    const fit = big ? tileFor(shape, panel, area, beside)[vertical ? "height" : "width"] : TILE
    const tile = Math.floor(Math.min(most, Math.max(least, panel.tile ?? Math.min(fit, TILE))))
    const item = {
        big: { width: tile, height: tileHeight(tile) },
        // Ao lado da barra o vídeo pode ficar estreito, e o nome do recolhido ainda precisa caber.
        small: { width: vertical ? Math.max(tile, beside ? row : 0) : Math.min(row, Math.max(1, area.width - width)), height: low },
    }
    const length = Math.max(0, big + small - 1) * GAP + (vertical ? big * item.big.height + small * low : big * tile + small * item.small.width)
    if (vertical) {
        const overflow = length + height > area.height
        return {
            tile,
            item,
            overflow,
            beside,
            width: Math.min(area.width, Math.max(bar.width + BORDER, (small ? item.small.width : tile) + width + (overflow ? SCROLL : 0))),
            height: Math.max(bar.height + BORDER, overflow ? area.height : length + height),
        }
    }
    const overflow = length + width > area.width
    return {
        tile,
        item,
        overflow,
        beside,
        width: overflow ? area.width : Math.max(bar.width + BORDER, length + width),
        height: Math.max(bar.height + BORDER, Math.min(area.height, Math.max(big ? item.big.height : 0, small ? low : 0) + height + (overflow ? SCROLL : 0))),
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

/** Onde estão a alça e os botões do painel. */
export function placeBar(rect: WindowRect, { beside }: Frame, touch: boolean): WindowRect {
    const { bar } = sizes(touch)
    return { ...rect, width: beside ? bar.width + BORDER : rect.width, height: beside ? rect.height : bar.height + BORDER }
}
/**
 * Lugar dos pedidos de travessia, que são pintados por cima do painel: recuos a partir do canto superior direito da área, e a largura. Eles
 * desviam do painel inteiro. Sem espaço para isso, cobrem vídeos, mas nunca a barra: ela continua podendo tirar o painel dali. A lista pode
 * ir até `REQUESTS_GAP` abaixo da área, e o recuo de baixo conta daí. Com `tight`, não há onde ler os pedidos em
 * volta da barra: no lugar da lista vai um botão, que os abre a pedido do mestre.
 */
export function placeRequests(panel: WindowRect, bar: WindowRect, area: WindowSize) {
    const spot = { top: 0, right: 0, bottom: 0, width: REQUESTS_WIDTH, tight: false }
    const at = (patch: Partial<typeof spot>) => ({ ...spot, ...patch })
    const around = ({ x, y, width, height }: WindowRect) => ({
        left: x - REQUESTS_GAP,
        right: area.width - x - width - REQUESTS_GAP,
        above: y - REQUESTS_GAP,
        below: area.height - y - height - REQUESTS_GAP,
    })
    const over = (rect: WindowRect) => at({ bottom: area.height - rect.y + 2 * REQUESTS_GAP }),
        under = (rect: WindowRect) => at({ top: rect.y + rect.height + REQUESTS_GAP })
    const beside = (rect: WindowRect, widest = REQUESTS_WIDTH) => {
        const { left, right } = around(rect),
            width = Math.min(widest, Math.max(left, right))
        return at({ width, right: right >= left ? 0 : area.width - rect.x + REQUESTS_GAP })
    }
    for (const rect of [panel, bar]) {
        const { left, right, above, below } = around(rect)
        if (right >= REQUESTS_WIDTH) return at({})
        if (above >= REQUESTS_MIN_HEIGHT) return over(rect)
        if (Math.max(left, right) >= REQUESTS_MIN_WIDTH) return beside(rect)
        if (below >= REQUESTS_MIN_HEIGHT) return under(rect)
    }
    // Área mínima: uma lista estreita ao lado da barra ou, sem espaço nem para ela, só o botão.
    const { left, right, above, below } = around(bar),
        side = Math.max(left, right)
    if (side >= REQUESTS_LEAST_WIDTH) return beside(bar)
    const place = side < REQUESTS_BUTTON && Math.max(above, below) >= REQUESTS_BUTTON ? (above > below ? over(bar) : under(bar)) : beside(bar, REQUESTS_BUTTON)
    return { ...place, width: REQUESTS_BUTTON, tight: true }
}

/**
 * Borda mais próxima dentro da distância. Sem folga no eixo, as duas estão encostadas: vale a de antes. Com pouca folga a faixa encolhe:
 * metade do curso, no meio, é sempre livre.
 */
function dock<Side>(start: number, slack: number, near: number, [first, last]: [Side, Side], before: Side | undefined) {
    if (slack < 1) return before
    if (Math.min(start, slack - start) > Math.min(near, slack / 4)) return undefined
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
 * Redimensiona pela borda ou pelo canto. `from` é o painel no início do gesto e `to` o retângulo pedido pelo ponteiro, sem os limites da área:
 * eles são aplicados aqui. A largura do vídeo segue o eixo que mais variou, e a borda oposta à arrastada fica parada. Com a lista já
 * ocupando a área toda, puxar para fora no sentido dela amplia os vídeos, e a lista rola.
 */
export function resizePanel(shape: Shape, panel: Panel, from: { rect: WindowRect; tile: number }, to: WindowRect, edge: WindowEdge, area: WindowSize): Panel {
    if (!shape.big) return panel
    const { rect, tile: before } = from,
        vertical = panel.orientation === "vertical",
        horizontally = /[ew]/.test(edge),
        vertically = /[ns]/.test(edge)
    // Espaço da borda parada até o fim da área: o painel cresce só para o lado arrastado.
    const room = {
        width: edge.includes("w") ? rect.x + rect.width : area.width - rect.x,
        height: edge.includes("n") ? rect.y + rect.height : area.height - rect.y,
    }
    // Um vídeo pouco maior já faria a lista rolar: ela não tem para onde crescer. O arredondamento pode deixar uns pixels de folga.
    const filled = measurePanel(shape, { ...panel, tile: before + 2 }, area).overflow
    const dx = Math.min(to.width - rect.width, filled && !vertical ? Infinity : room.width - rect.width),
        dy = Math.min(to.height - rect.height, filled && vertical ? Infinity : room.height - rect.height)
    // No sentido da lista, o que se arrasta é dividido entre os vídeos. Quando ela já enche a área, a borda não anda, e cada um cresce por inteiro.
    const share = (d: number) => (filled && d > 0 ? 1 : shape.big)
    const byWidth = dx / (vertical ? 1 : share(dx)),
        byHeight = (dy * 16) / 9 / (vertical ? share(dy) : 1)
    const wider = horizontally && (!vertically || Math.abs(dx) / rect.width >= Math.abs(dy) / rect.height)
    const limit = tileFor(shape, panel, room, isShort(shape.touch, area)),
        widest = horizontally && (vertical || !filled) ? limit.width : Infinity,
        tallest = vertically && (!vertical || !filled) ? limit.height : Infinity,
        most = Math.max(before, Math.min(widest, tallest))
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
