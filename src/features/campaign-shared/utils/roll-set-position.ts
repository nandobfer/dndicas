export type Box = { left: number; top: number; width: number; height: number }
export type RollSidePlace = Box & {
    /** Não coube ao lado do dado: foi para a linha de cima ou de baixo. */
    wrapped: boolean
}
/** Espaço entre os botões, em relação à largura deles: 2 px para 24 px. */
const GAP = 1 / 12

/**
 * Onde ficam os botões de desvantagem (`left`) e vantagem (`right`), em px da tela. `center` é o dado como aparece, já com o zoom da
 * ficha, e nunca muda de lugar. Cada área encosta nele e inclui o espaço entre os botões, para o ponteiro passar sem sair do conjunto.
 * Sem espaço em `bounds`, o lado é trazido para dentro e, se cobrisse o dado, vai para outra linha.
 */
export function placeRollSet(center: Box, bounds: Box) {
    const { left, top, width, height } = center
    const right = left + width,
        reach = width * (1 + GAP)
    const start = bounds.left,
        end = bounds.left + bounds.width
    const wrap = (x: number): RollSidePlace => {
        const below = top + height
        return {
            left: Math.max(start, Math.min(x, end - width)),
            top: below + height <= bounds.top + bounds.height ? below : top - height,
            width,
            height,
            wrapped: true,
        }
    }
    return {
        left: left - reach >= start ? { left: left - reach, top, width: reach, height, wrapped: false } : wrap(left - reach),
        right: right + reach <= end ? { left: right, top, width: reach, height, wrapped: false } : wrap(right),
    }
}
