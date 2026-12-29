import type { Point } from "../../maps/geometry"
import type { Preview } from "../../server/token-realtime"
import type { SourceMove } from "../../vision/scene"

export type MovePreview = Preview & {
    session: string
    /** Tokens que saíram da visão neste arraste. */
    gone?: string[]
    /** Luzes que se movem sem que o token delas apareça. */
    sources?: SourceMove[]
    /** Onde cada item estava na tela quando este quadro chegou. */
    from: Map<string, Point>
}
/** Tempo, em ms, para alcançar a posição recebida. */
export const GLIDE = 65
export function interpolate(a: Point, b: Point, elapsed: number, span = GLIDE) {
    const t = Math.max(0, Math.min(1, elapsed / span))
    return t >= 1 ? { x: b.x, y: b.y } : { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}
/** O arraste recebido ainda não alcançou a posição dele. */
export const gliding = (frame: MovePreview, now: number) => frame.from.size > 0 && now - frame.at < GLIDE
/** Troca as posições de quem tem um ponto de partida. `at` recebe o que se move, na ordem: itens e, depois, luzes. */
export function placeFrame(frame: MovePreview, at: (from: Point, to: Point) => Point): MovePreview {
    const place = (id: string, to: Point) => {
        const from = frame.from.get(id)
        return from ? at(from, to) : to
    }
    return {
        ...frame,
        items: frame.items.map((i) => ({ ...i, position: place(i.id, i.position) })),
        sources: frame.sources?.map((s) => ({ ...s, position: place(s.key, s.position) })),
    }
}
/** Arrastes alheios na posição em que aparecem em `now`. Quem já chegou sai como veio. */
export const glideFrames = (frames: MovePreview[], now: number) =>
    frames.map((frame) => (gliding(frame, now) ? placeFrame(frame, (from, to) => interpolate(from, to, now - frame.at)) : frame))
