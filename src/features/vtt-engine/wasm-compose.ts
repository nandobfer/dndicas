import { EngineFailure, MAX_COMPOSE_DIRTY, MAX_COMPOSE_RECTS, type ComposeEngine, type ComposePlan, type ComposeRect, type ComposeView } from "./contracts"

export const composeExports = ["meridiano_compose_plan"] as const
/** Números por vista e cabeçalho da resposta, como em `engine/crates/meridiano-wasm/src/compose.rs`. */
const VIEW = 6
const HEAD = 4

/** Lê o plano. Um retângulo fora do Canvas, uma faixa descoberta de menos ou um deslocamento que a câmera não fez invalida tudo. */
function readPlan(data: Float64Array, before: ComposeView | null, now: ComposeView): ComposePlan {
    const [full, dx, dy, count] = data,
        { width, height, density } = now,
        whole = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max
    if ((full !== 0 && full !== 1) || !whole(count, 0, MAX_COMPOSE_RECTS)) throw new EngineFailure("result")
    let area = 0
    const rects = Array.from({ length: count }, (_, i): ComposeRect => {
        const [x, y, w, h] = data.subarray(HEAD + i * 4, HEAD + i * 4 + 4)
        if (!whole(x, 0, width) || !whole(y, 0, height) || !whole(w, 1, width - x) || !whole(h, 1, height - y)) throw new EngineFailure("result")
        area += w * h
        return [x, y, w, h]
    })
    const right = full
        ? dx === 0 && dy === 0 && count === 1 && area === width * height
        : !!before &&
          before.width === width && before.height === height && before.zoom === now.zoom && before.density === density &&
          whole(dx, 1 - width, width - 1) && whole(dy, 1 - height, height - 1) &&
          Math.abs((now.x - before.x) * density - dx) < 1e-3 && Math.abs((now.y - before.y) * density - dy) < 1e-3 &&
          area >= width * height - (width - Math.abs(dx)) * (height - Math.abs(dy))
    if (!right) throw new EngineFailure("result")
    return { full: !!full, dx, dy, rects }
}

/** Composição no binário, pelo buffer numérico compartilhado. */
export function createWasmCompose(plan: (count: number) => number, buffer: () => Float64Array): ComposeEngine {
    return {
        plan(before, now, dirty) {
            if (dirty.length > MAX_COMPOSE_DIRTY) throw new EngineFailure("result")
            const view = buffer()
            const write = (at: number, v: ComposeView) => view.set([v.width, v.height, v.x, v.y, v.zoom, v.density], at)
            write(0, now)
            if (before) write(VIEW, before)
            else view[VIEW] = 0
            dirty.forEach((rect, i) => view.set(rect, VIEW * 2 + i * 4))
            if (plan(dirty.length) !== 1) throw new EngineFailure("result")
            return readPlan(buffer(), before, now)
        },
    }
}

/** A câmera andou para um lado, e uma região mudou em cima da faixa descoberta. */
export function verifyCompose(compose: ComposeEngine) {
    const view = { width: 100, height: 50, x: 0, y: 0, zoom: 1, density: 2 },
        { full, dx, dy, rects } = compose.plan(view, { ...view, x: 5 }, [[8.5, 10, 4, 2]]),
        other = compose.plan(view, { ...view, x: 0.2 }, [])
    return !full && dx === 10 && dy === 0 && rects.join("|") === "0,0,10,50|10,10,3,2" && other.full
}
