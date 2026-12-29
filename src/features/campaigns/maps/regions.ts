import { EngineFailure, MAP_BLOCK, MAX_MAP_REGIONS, type MapPlan, type MapRegion, type MapView } from "@/features/vtt-engine/contracts"

/** Maior lado aceito. Bem acima do limite de envio: só barra entrada sem sentido. */
const MAX_SIDE = 1 << 20
/** Folga para trocar o nível em uso por um mais grosso. Vale só para manter detalhe a mais, nunca a menos. */
const HOLD = 1.25

const positive = (n: number) => Number.isFinite(n) && n > 0
export const plannable = ({ width, height, x, y, zoom, viewWidth, viewHeight, density }: MapView) =>
    [width, height, zoom, viewWidth, viewHeight, density].every(positive) && Math.max(width, height) <= MAX_SIDE && Number.isFinite(x) && Number.isFinite(y)

type Span = { first: number; last: number }
/** Blocos que tocam o trecho visível de um eixo, ou `null` se o mapa está fora da tela. */
function span(from: number, to: number, length: number, size: number): Span | null {
    const start = Math.max(0, from),
        end = Math.min(length, to)
    if (start >= end) return null
    return { first: Math.floor(start / size), last: Math.ceil(end / size) - 1 }
}

/**
 * Referência do planejamento de regiões, repetida em `engine/crates/meridiano-core/src/map.rs` com a mesma ordem de operações.
 * No nível `n`, um pixel guardado vale `2^n` pixels do mapa. As regiões visíveis vêm primeiro, do centro da tela para fora; depois, a
 * volta delas. No nível 0 o original já é a melhor fonte, e não há volta a preparar.
 */
export function planRegions(view: MapView, previous: number | null): MapPlan {
    if (!plannable(view)) throw new EngineFailure("result")
    const { width, height, x, y, zoom, viewWidth, viewHeight, density } = view
    const side = Math.max(width, height),
        scale = zoom * density
    let top = 0
    for (let size = MAP_BLOCK; size < side; size *= 2) top++
    let level = 0,
        step = 1
    while (level < top && 0.5 / step >= scale) {
        level++
        step *= 2
    }
    if (previous !== null && previous === level - 1 && 1 / step < scale * HOLD) {
        level--
        step /= 2
    }
    const left = (0 - x) / zoom,
        right = (viewWidth - x) / zoom,
        above = (0 - y) / zoom,
        below = (viewHeight - y) / zoom
    let size: number, cols: Span | null, rows: Span | null
    for (;;) {
        size = MAP_BLOCK * step
        cols = span(left, right, width, size)
        rows = span(above, below, height, size)
        if (!cols || !rows) return { level, visible: 0, regions: [] }
        if (level >= top || (cols.last - cols.first + 1) * (rows.last - rows.first + 1) <= MAX_MAP_REGIONS) break
        level++
        step *= 2
    }
    const center = { x: (viewWidth / 2 - x) / zoom, y: (viewHeight / 2 - y) / zoom }
    const at = (col: number, row: number): MapRegion => ({
        col,
        row,
        x: col * size,
        y: row * size,
        width: Math.min(size, width - col * size),
        height: Math.min(size, height - row * size),
    })
    const distance = (r: MapRegion) => {
        const dx = r.x + r.width / 2 - center.x,
            dy = r.y + r.height / 2 - center.y
        return dx * dx + dy * dy
    }
    const nearest = (list: MapRegion[]) => list.sort((a, b) => distance(a) - distance(b) || a.row - b.row || a.col - b.col)
    const seen: MapRegion[] = [],
        around: MapRegion[] = []
    for (let row = rows.first; row <= rows.last; row++) for (let col = cols.first; col <= cols.last; col++) seen.push(at(col, row))
    if (level > 0) {
        const lastCol = Math.ceil(width / size) - 1,
            lastRow = Math.ceil(height / size) - 1
        for (let row = Math.max(0, rows.first - 1); row <= Math.min(lastRow, rows.last + 1); row++)
            for (let col = Math.max(0, cols.first - 1); col <= Math.min(lastCol, cols.last + 1); col++) {
                const visible = row >= rows.first && row <= rows.last && col >= cols.first && col <= cols.last
                if (!visible && seen.length + around.length < MAX_MAP_REGIONS) around.push(at(col, row))
            }
    }
    return { level, visible: seen.length, regions: [...nearest(seen), ...nearest(around)] }
}
