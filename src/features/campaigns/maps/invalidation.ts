import { MAX_COMPOSE_DIRTY, type ComposeRect, type ComposeView } from "@/features/vtt-engine/contracts"
import type { Frame } from "./renderer"

/** `back`: mapa, terreno e luz. `front`: tudo o que fica por cima. */
export type Surface = "back" | "front"
/** `[x, y, largura, altura]` em coordenadas do mapa. */
export type Box = readonly [number, number, number, number]
/**
 * O que mudou desde o último quadro. Sem valor, tudo. `camera`: só a vista. `described`: algo que as camadas sabem descrever; quem não
 * descreve é refeito inteiro. Com `surface`, só ela: `boxes` limita às regiões dadas.
 */
export type Change = "camera" | "described" | { surface: Surface; boxes?: readonly Box[] }
type Damage = { /** Alguém pediu esta superfície, ainda que nada apareça na tela. */ asked: boolean; full: boolean; boxes: Box[] }
export type Damages = Record<Surface, Damage> & { /** Algo além da câmera mudou. */ content: boolean }

const none = (full = false): Damage => ({ asked: full, full, boxes: [] })
export const everything = (): Damages => ({ content: true, back: none(true), front: none(true) })

/** Pedidos acumulados entre dois quadros. O que chega durante o desenho vale para o seguinte. */
export function damageLog() {
    let pending: Damages = { content: false, back: none(), front: none() }
    return {
        add(change?: Change) {
            if (!change) {
                pending = everything()
                return
            }
            if (change === "camera") return
            pending.content = true
            if (change === "described") return
            const damage = pending[change.surface]
            damage.asked = true
            if (change.boxes) damage.boxes.push(...change.boxes)
            else damage.full = true
        },
        take() {
            const taken = pending
            pending = { content: false, back: none(), front: none() }
            return taken
        },
    }
}

/**
 * Algo que a camada pinta. `parts` identifica a aparência; `box` cobre tudo o que é pintado, no zoom do quadro em que foi descrito, e só é
 * lida se algo mudar.
 */
export type Trace = { id: string; parts: readonly unknown[]; box: () => Box }
/** Resposta de uma camada antes da pintura. `boxes`: regiões alteradas. `full`: não dá para limitar o que mudou. */
export type Description = { traces?: readonly Trace[]; boxes?: readonly Box[]; full?: boolean }
/** Para o que não tem limite conhecido: maior do que qualquer mapa. */
export const everywhere = (): Box => [-1e9, -1e9, 2e9, 2e9]
/** Caixa em volta dos pontos, com folga. */
export function boxOf(points: readonly { x: number; y: number }[], margin: number): Box {
    let left = Infinity,
        top = Infinity,
        right = -Infinity,
        bottom = -Infinity
    for (const { x, y } of points) {
        left = Math.min(left, x)
        top = Math.min(top, y)
        right = Math.max(right, x)
        bottom = Math.max(bottom, y)
    }
    return [left - margin, top - margin, right - left + 2 * margin, bottom - top + 2 * margin]
}
/** Para a camada que só muda quando é registrada de novo ou quando alguém pede tudo. */
export const fixed = (): Description => ({})

const same = (a: Trace, b: Trace) => a.parts.length === b.parts.length && a.parts.every((part, i) => Object.is(part, b.parts[i]))

/** Compara o que uma camada pinta agora com o que pintou no quadro anterior. */
export function traceBook() {
    let known = new Map<string, Trace>()
    /** Regiões a refazer. */
    return (traces: readonly Trace[]): Box[] => {
        const before = known,
            boxes: Box[] = []
        known = new Map(traces.map((trace) => [trace.id, trace]))
        const mark = ({ box }: Trace) => void boxes.push(box())
        for (const [id, old] of before) if (!known.has(id)) mark(old)
        const kept = [...before.keys()].filter((id) => known.has(id))
        let at = 0
        for (const [id, now] of known) {
            const old = before.get(id)
            // Trocar de lugar na pilha muda quem cobre quem.
            if (old && kept[at++] === id && same(old, now)) continue
            if (old) mark(old)
            mark(now)
        }
        return boxes
    }
}

/** Folga, em pixels do Canvas, para a suavização das bordas. */
const MARGIN = 2
/** Regiões do mapa em pixels do Canvas, só o que aparece. `null`: alguma não tem limite confiável. */
export function onCanvas(boxes: readonly Box[], { width, height, x, y, zoom, density }: ComposeView): ComposeRect[] | null {
    const rects: ComposeRect[] = []
    for (const [bx, by, w, h] of boxes) {
        const left = Math.max(0, (bx * zoom + x) * density - MARGIN),
            top = Math.max(0, (by * zoom + y) * density - MARGIN),
            right = Math.min(width, ((bx + w) * zoom + x) * density + MARGIN),
            bottom = Math.min(height, ((by + h) * zoom + y) * density + MARGIN)
        if (![left, top, right, bottom].every(Number.isFinite)) return null
        if (right > left && bottom > top) rects.push([left, top, right - left, bottom - top])
    }
    if (rects.length <= MAX_COMPOSE_DIRTY) return rects
    const left = Math.min(...rects.map((r) => r[0])),
        top = Math.min(...rects.map((r) => r[1]))
    return [[left, top, Math.max(...rects.map((r) => r[0] + r[2])) - left, Math.max(...rects.map((r) => r[1] + r[3])) - top]]
}

/**
 * Conta de uma camada, feita uma vez por quadro: ao descrever ou, se ninguém pediu a descrição, na própria pintura. Os recortes de um
 * mesmo quadro pintam o mesmo resultado.
 */
export function prepared<T>(compute: (frame: Frame) => T) {
    let ready: { value: T } | undefined
    return {
        describe: (frame: Frame) => (ready = { value: compute(frame) }).value,
        paint(frame: Frame) {
            const { value } = ready ?? { value: compute(frame) }
            ready = undefined
            return value
        },
    }
}
