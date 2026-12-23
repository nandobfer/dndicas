import type { spatialIndex } from "../barriers/collision"
import { sweepToken } from "../barriers/collision"
import { add, rotate, type Point } from "../maps/geometry"
import type { Dimensions, Grid } from "../maps/schema"
import type { Shape } from "../tokens/schema"
import { snapTokenPosition, tokenBounds } from "../tokens/geometry"
import { PASSAGE_REACH } from "./schema"

type Body = Pick<Shape, "position" | "size" | "rotation" | "circle">
/** Voltas de células procuradas em torno da chegada. */
const RINGS = 6
/** Folga para tokens encostados não contarem como sobrepostos. */
const TOUCH = 1e-6

export const reaches = (t: Pick<Shape, "position" | "size">, at: Point, size: number) =>
    Math.hypot(t.position.x - at.x, t.position.y - at.y) <= (Math.max(t.size.width, t.size.height) / 2 + PASSAGE_REACH) * size + TOUCH

function overlap(a: Body, b: Body, size: number) {
    const p = tokenBounds(a as Shape, size),
        q = tokenBounds(b as Shape, size)
    return p.min.x < q.max.x - TOUCH && q.min.x < p.max.x - TOUCH && p.min.y < q.max.y - TOUCH && q.min.y < p.max.y - TOUCH
}
/** Células em volta do ponto, da mais próxima para a mais distante. */
function around(grid: Grid): Point[] {
    const cells: Point[] = []
    for (let x = -RINGS; x <= RINGS; x++) for (let y = -RINGS; y <= RINGS; y++) cells.push({ x, y })
    return cells
        .sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y) || a.y - b.y || a.x - b.x)
        .map((c) => rotate({ x: c.x * grid.size, y: c.y * grid.size }, grid.rotation))
}
/**
 * Lugar livre de cada token perto da chegada, na ordem recebida: dentro do mapa, sem sobrepor outro token e sem
 * parede entre a chegada e ele. Sem espaço para todos: `undefined`, e ninguém se move.
 */
export function arrive(
    tokens: Body[],
    at: Point,
    { grid, map, occupied, walls }: { grid: Grid; map: Dimensions; occupied: Body[]; walls: ReturnType<typeof spatialIndex> },
) {
    const offsets = around(grid),
        taken = [...occupied],
        placed: Point[] = []
    for (const token of tokens) {
        const spot = offsets
            .map((o) => snapTokenPosition(grid, add(at, o), token.size, false))
            .find((position) => {
                const body = { ...token, position },
                    { min, max } = tokenBounds(body as Shape, grid.size)
                if (min.x < -TOUCH || min.y < -TOUCH || max.x > map.width + TOUCH || max.y > map.height + TOUCH) return false
                return !taken.some((other) => overlap(body, other, grid.size)) && !sweepToken(token, at, position, grid.size, walls)
            })
        if (!spot) return
        placed.push(spot)
        taken.push({ ...token, position: spot })
    }
    return placed
}
