import { EngineFailure, MAX_COMPOSE_DIRTY, MAX_COMPOSE_RECTS, type ComposeEngine, type ComposePlan, type ComposeRect, type ComposeView } from "@/features/vtt-engine/contracts"

const MAX_SIDE = 32768
/** Distância de um pixel inteiro ainda aceita como inteira: é só o erro da soma da câmera. */
const WHOLE = 1e-6

function valid({ width, height, x, y, zoom, density }: ComposeView) {
    const side = (n: number) => Number.isInteger(n) && n >= 1 && n <= MAX_SIDE,
        scale = (n: number) => Number.isFinite(n) && n > 0
    return side(width) && side(height) && scale(zoom) && scale(density) && Number.isFinite(x) && Number.isFinite(y)
}
/** Pixels que o quadro andou, ou nada se não forem inteiros ou se nada do anterior continuar na tela. */
function shift(from: number, to: number, density: number, side: number) {
    const moved = (to - from) * density,
        whole = Math.floor(moved + 0.5)
    return Math.abs(moved - whole) <= WHOLE && Math.abs(whole) < side ? whole : undefined
}
/** Acrescenta só o que ainda não está coberto. `false`: não coube. */
function add(list: ComposeRect[], rect: ComposeRect, from = 0): boolean {
    const [x, y, w, h] = rect
    if (w <= 0 || h <= 0) return true
    const right = x + w,
        bottom = y + h
    for (let i = from; i < list.length; i++) {
        const [a, b, width, height] = list[i],
            c = a + width,
            d = b + height
        if (a >= right || b >= bottom || c <= x || d <= y) continue
        const top = Math.max(y, b),
            low = Math.min(bottom, d)
        return (
            add(list, [x, y, w, b - y], i + 1) &&
            add(list, [x, d, w, bottom - d], i + 1) &&
            add(list, [x, top, a - x, low - top], i + 1) &&
            add(list, [c, top, right - c, low - top], i + 1)
        )
    }
    if (list.length === MAX_COMPOSE_RECTS) return false
    list.push(rect)
    return true
}
function reuse(before: ComposeView | null, now: ComposeView, dirty: readonly ComposeRect[]): ComposePlan | undefined {
    const { width, height, zoom, density } = now
    if (!before || before.width !== width || before.height !== height || before.zoom !== zoom || before.density !== density) return
    const dx = shift(before.x, now.x, density, width),
        dy = shift(before.y, now.y, density, height)
    if (dx === undefined || dy === undefined) return
    const rects: ComposeRect[] = []
    // As faixas que a câmera descobriu, sem repetir o canto.
    add(rects, [dx > 0 ? 0 : width + dx, 0, Math.abs(dx), height])
    add(rects, [Math.max(dx, 0), dy > 0 ? 0 : height + dy, width - Math.abs(dx), Math.abs(dy)])
    for (const [x, y, w, h] of dirty) {
        const left = Math.max(0, Math.floor(x)),
            top = Math.max(0, Math.floor(y))
        if (!add(rects, [left, top, Math.min(width, Math.ceil(x + w)) - left, Math.min(height, Math.ceil(y + h)) - top])) return
    }
    // Perto do Canvas inteiro, recortar custa mais do que refazer tudo.
    if (rects.reduce((sum, [, , w, h]) => sum + w * h, 0) * 4 >= width * height * 3) return
    return { full: false, dx, dy, rects }
}
export const wholePlan = ({ width, height }: Pick<ComposeView, "width" | "height">): ComposePlan => ({ full: true, dx: 0, dy: 0, rects: [[0, 0, width, height]] })

/** O que se aproveita do quadro anterior. É a referência de `engine/crates/meridiano-core/src/compose.rs`. */
export const classicCompose: ComposeEngine = {
    plan(before, now, dirty) {
        const sound = dirty.length <= MAX_COMPOSE_DIRTY && dirty.every((r) => r.every(Number.isFinite) && r[2] >= 0 && r[3] >= 0)
        if (!valid(now) || (before && !valid(before)) || !sound) throw new EngineFailure("result")
        return reuse(before, now, dirty) ?? wholePlan(now)
    },
}
