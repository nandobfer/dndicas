import type { ShownNode } from "./graph"

/**
 * Posições em anéis (DND-139): cada nó novo vai para o lugar livre mais perto de quem o abriu, para fora do centro. A conta é sempre a
 * mesma para a mesma ordem, e quem já tem lugar não se move. Módulo puro.
 */
export interface Point {
    x: number
    y: number
}
/** Espaço reservado para cada nó, com a folga. */
export const NODE_SPACE = { width: 190, height: 150 } as const
const RING = 250
const STEP = 110
const SLOT = 95
/** Num mapa largo os anéis se abrem para os lados, e a rede ocupa a tela em vez de encolher. */
const WIDE_STRETCH = 1.6
/** Distância mínima entre uma linha e o retrato de outro nó, enquanto há poucos: depois disso só importa não sobrepor. */
const LINE_GAP = 56
const LINE_LIMIT = 36
const LINE_RINGS = 6

/** Distância de um ponto ao trecho entre o centro e o fim. */
function gap(point: Point, center: Point, end: Point) {
    const [dx, dy, px, py] = [end.x - center.x, end.y - center.y, point.x - center.x, point.y - center.y]
    const along = Math.min(1, Math.max(0, (px * dx + py * dy) / (dx * dx + dy * dy || 1)))
    return Math.hypot(px - along * dx, py - along * dy)
}

export function placeNodes(shown: readonly ShownNode[], kept: ReadonlyMap<string, Point> = new Map(), wide = true): Map<string, Point> {
    const stretch = wide ? WIDE_STRETCH : 1
    const placed = new Map<string, Point>()
    const grid = new Map<string, Point[]>()
    const cell = ({ x, y }: Point) => [Math.floor(x / NODE_SPACE.width), Math.floor(y / NODE_SPACE.height)] as const
    const put = (id: string, point: Point) => {
        placed.set(id, point)
        const key = cell(point).join()
        grid.set(key, [...(grid.get(key) ?? []), point])
    }
    const free = (point: Point) => {
        const [column, row] = cell(point)
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if ((grid.get(`${column + i},${row + j}`) ?? []).some((other) => Math.abs(other.x - point.x) < NODE_SPACE.width && Math.abs(other.y - point.y) < NODE_SPACE.height)) return false
        return true
    }
    for (const { id } of shown) if (kept.has(id)) put(id, kept.get(id)!)
    const siblings = new Map<string | null, number>()
    const total = new Map<string | null, number>()
    const parents = new Map(shown.map(({ id, parent }) => [id, parent]))
    for (const { parent } of shown) total.set(parent, (total.get(parent) ?? 0) + 1)
    for (const { id, parent } of shown) {
        const index = siblings.get(parent) ?? 0
        siblings.set(parent, index + 1)
        if (placed.has(id)) continue
        const center = (parent !== null && placed.get(parent)) || { x: 0, y: 0 }
        const above = parent === null ? null : (parents.get(parent) ?? null)
        const origin = above === null ? null : placed.get(above)
        // Em volta do centro, os vizinhos se espalham; dos demais, seguem para fora.
        const wanted = origin ? Math.atan2(center.y - origin.y, (center.x - origin.x) / stretch) : (index * 2 * Math.PI) / Math.max(1, total.get(parent) ?? 1) - Math.PI / 2
        const others = parent === null ? [] : shown.flatMap((other) => (other.parent === parent && other.id !== id && placed.has(other.id) ? [placed.get(other.id)!] : []))
        const clear = (point: Point) => others.every((other) => gap(other, center, point) >= LINE_GAP && gap(point, center, other) >= LINE_GAP)
        put(id, spot(center, wanted, stretch, free, others.length < LINE_LIMIT ? clear : null, parent === null))
    }
    return placed
}

function spot(center: Point, wanted: number, stretch: number, free: (point: Point) => boolean, clear: ((point: Point) => boolean) | null, root: boolean): Point {
    if (root && free(center)) return center
    let crowded: Point | null = null
    for (let radius = RING; ; radius += STEP) {
        // Nenhum lugar por perto com a linha livre: vale o primeiro sem sobreposição.
        if (crowded && radius > RING + STEP * LINE_RINGS) return crowded
        const slots = Math.max(8, Math.floor((2 * Math.PI * radius) / SLOT))
        for (let i = 0; i < slots; i++) {
            // 0, +1, -1, +2, -2…: do ângulo pedido para os lados.
            const turn = ((i % 2 ? 1 : -1) * Math.ceil(i / 2) * 2 * Math.PI) / slots
            const point = { x: Math.round(center.x + Math.cos(wanted + turn) * radius * stretch), y: Math.round(center.y + Math.sin(wanted + turn) * radius) }
            if (!free(point)) continue
            if (!clear || clear(point)) return point
            crowded ??= point
        }
    }
}
