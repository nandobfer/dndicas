export type Box = { left: number; top: number; width: number; height: number }
export type RollSidePlace = Box & {
    /** Lado do botão, igual ao do dado. A área pode ser maior: ela também cobre o caminho até ele. */
    size: number
    /** Não coube ao lado do dado: foi para a linha de cima ou de baixo. */
    wrapped?: "above" | "below"
}
/** Espaço entre os botões, em relação à largura deles: 2 px para 24 px. */
const GAP = 1 / 12

const overlap = (a: Box, b: Box) => {
    const left = Math.max(a.left, b.left),
        top = Math.max(a.top, b.top)
    return { left, top, right: Math.min(a.left + a.width, b.left + b.width), bottom: Math.min(a.top + a.height, b.top + b.height) }
}
/** Alguma parte do dado aparece: é o bastante para clicar nele e, portanto, para abrir os lados. */
export function inSight(center: Box, view: Box) {
    const seen = overlap(center, view)
    return seen.left < seen.right && seen.top < seen.bottom
}

/**
 * Onde ficam os botões de desvantagem (`left`) e vantagem (`right`), em px da tela. `center` é o dado como aparece, já com o zoom da
 * ficha, e nunca muda de lugar. Cada área encosta nele e inclui o espaço entre os botões, para o ponteiro passar sem sair do conjunto.
 * Sem espaço em `bounds`, o lado é trazido para dentro e, se cobrisse o dado, vai para outra linha. `view` é a parte visível da ficha:
 * com o dado cortado por ela, os lados ficam junto do pedaço que aparece.
 */
export function placeRollSet(center: Box, bounds: Box, view = bounds) {
    const { left, top, width, height } = center
    const right = left + width,
        bottom = top + height,
        reach = width * (1 + GAP)
    const seen = overlap(view, bounds)
    const row = Math.max(seen.top, Math.min(top, seen.bottom - height))
    const wrap = (x: number): RollSidePlace => {
        const at = { left: Math.max(seen.left, Math.min(x, seen.right - width)), width, size: height }
        const end = Math.max(bottom, row + height) + height
        if (end <= seen.bottom) return { ...at, top: bottom, height: end - bottom, wrapped: "below" }
        const start = Math.min(top, row) - height
        return { ...at, top: start, height: top - start, wrapped: "above" }
    }
    const beside = (x: number): RollSidePlace => ({ left: x, top: row, width: reach, height, size: height })
    return {
        left: left >= seen.left && left - reach >= bounds.left ? beside(left - reach) : wrap(left - reach),
        right: right <= seen.right && right + reach <= bounds.left + bounds.width ? beside(right) : wrap(right),
    }
}
