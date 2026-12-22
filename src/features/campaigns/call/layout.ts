import type { Preferences } from "./preferences"
type Point = { x: number; y: number }
export function clampCard(p: Point, w: number, h: number, width: number, height: number) {
    return { x: Math.max(0, Math.min(w - width, p.x)), y: Math.max(0, Math.min(h - height, p.y)) }
}
/** Altura do vídeo recolhido, com o ponteiro e com o dedo (alvos de 44 px). */
export const SMALL_HEIGHT = 38,
    SMALL_TOUCH_HEIGHT = 48
export function arrange(ids: string[], prefs: Preferences, w: number, h: number, low = SMALL_HEIGHT) {
    const compact = w < 660 || h < 300
    const width = Math.min(w, compact ? 196 : 184)
    const order = [...new Set([...prefs.order.filter((id) => ids.includes(id)), ...ids])]
    const placed: { x: number; y: number; height: number }[] = []
    const cards = [...order]
        .sort((a, b) => Number(!!prefs.positions[b]) - Number(!!prefs.positions[a]))
        .map((id) => {
            const small = prefs.small[id] ?? (compact || ids.length * 112 > h)
            const height = Math.min(h, small ? low : 104)
            const preferred = clampCard(prefs.positions[id] ?? { x: w - width, y: 0 }, w, h, width, height)
            const fits = (p: Point) =>
                p.y + height <= h &&
                !placed.some((b) => Math.abs(b.x - p.x) < width + 6 && p.y < b.y + b.height + 6 && p.y + height + 6 > b.y)
            const candidates = [
                preferred,
                ...[w - width, 0].flatMap((x) => [0, ...placed.map((b) => b.y + b.height + 8)].map((y) => ({ x, y }))),
            ]
            const point = candidates.find(fits)
            placed.push({ ...(point ?? preferred), height })
            return { id, width, height, small, overflow: !point, ...(point ?? preferred) }
        })
    return cards.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
}
