import type { Dimensions } from "../maps/schema"
import type { MarkShape } from "./constants"
import type { AtlasPoint } from "./schema"

/** Geometria do atlas (DND-140), em pixels da imagem do lugar. */
export const insideImage = (points: readonly AtlasPoint[], { width, height }: Dimensions) => points.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x <= width && y <= height)

/** Leva os pontos para uma imagem de outras medidas, em proporção. */
export const scalePoints = (points: readonly AtlasPoint[], from: Dimensions, to: Dimensions): AtlasPoint[] => points.map(({ x, y }) => ({ x: Math.min(to.width, (x * to.width) / from.width), y: Math.min(to.height, (y * to.height) / from.height) }))

export function inArea({ x, y }: AtlasPoint, points: readonly AtlasPoint[]): boolean {
    let inside = false
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const a = points[i]!
        const b = points[j]!
        if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside
    }
    return inside
}

export function distanceToPath({ x, y }: AtlasPoint, points: readonly AtlasPoint[]): number {
    let best = Infinity
    points.forEach((a, i) => {
        const b = points[i + 1] ?? a
        const [dx, dy] = [b.x - a.x, b.y - a.y]
        const length = dx * dx + dy * dy
        const t = length ? Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / length)) : 0
        best = Math.min(best, Math.hypot(x - a.x - t * dx, y - a.y - t * dy))
    })
    return best
}

/** O item sob o ponteiro: um caminho perto dele, senão a menor área que o contém. `reach` é a folga, em pixels da imagem. */
export function markAt<T extends { shape: MarkShape; points: readonly AtlasPoint[] }>(marks: readonly T[], point: AtlasPoint, reach: number): T | null {
    const near = marks.filter((mark) => mark.shape === "path").map((mark) => ({ mark, distance: distanceToPath(point, mark.points) })).filter(({ distance }) => distance <= reach)
    if (near.length) return near.reduce((a, b) => (b.distance < a.distance ? b : a)).mark
    const areas = marks.filter((mark) => mark.shape === "area" && inArea(point, mark.points))
    return areas.length ? areas.reduce((a, b) => (areaOf(b.points) < areaOf(a.points) ? b : a)) : null
}
const areaOf = (points: readonly AtlasPoint[]) => Math.abs(points.reduce((sum, a, i) => sum + a.x * points[(i + 1) % points.length]!.y - points[(i + 1) % points.length]!.x * a.y, 0)) / 2

export interface LabelBox {
    x: number
    y: number
    width: number
    height: number
}
/** Quais rótulos cabem sem cobrir outro. A ordem é a prioridade: o primeiro sempre aparece. */
export function visibleLabels(boxes: readonly LabelBox[]): boolean[] {
    const placed: LabelBox[] = []
    return boxes.map((box) => {
        const free = placed.every((other) => box.x + box.width <= other.x || other.x + other.width <= box.x || box.y + box.height <= other.y || other.y + other.height <= box.y)
        if (free) placed.push(box)
        return free
    })
}

/** Onde fica o rótulo e o botão: o ponto, o meio da área ou o meio do caminho. */
export function anchorOf(shape: MarkShape, points: readonly AtlasPoint[]): AtlasPoint {
    if (shape === "path") {
        const lengths = points.slice(1).map((point, i) => Math.hypot(point.x - points[i]!.x, point.y - points[i]!.y))
        let left = lengths.reduce((a, b) => a + b, 0) / 2
        for (const [i, length] of lengths.entries()) {
            const [a, b] = [points[i]!, points[i + 1]!]
            if (left <= length && length) return { x: a.x + ((b.x - a.x) * left) / length, y: a.y + ((b.y - a.y) * left) / length }
            left -= length
        }
    }
    if (shape === "area") return { x: points.reduce((sum, { x }) => sum + x, 0) / points.length, y: points.reduce((sum, { y }) => sum + y, 0) / points.length }
    return points[0]!
}
