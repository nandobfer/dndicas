import type { Handle, Track } from "../engine/resources"
import type { Frame } from "../maps/renderer"
import type { Rect } from "./light-channels"

export const block = 256
/** Milissegundos de cálculo por quadro antes de reduzir a resolução do seguinte. */
export const LIGHT_LIMIT = 8
/** Pixels de cada Canvas de luz. O Safari do iOS não desenha acima de 16.777.216, e o mapa pode ter 32 milhões. */
const surface = 8000000,
    /** Menor resolução com a luz em movimento: um ponto a cada 16 pixels do mapa. */
    coarsest = 16

/** `fill` pinta os blocos sem cálculo. Com `alpha`, o bloco é apagado antes de receber o novo; sem `fill`, a camada só existe se for usada. */
export type Layer = { fill?: string; alpha?: boolean }
type Pixels = { width: number; height: number; layers: (Uint8ClampedArray<ArrayBuffer> | undefined)[] }
type Job = { id: string; key: string; rect: Rect }
/** Trecho do mapa coberto pelos Canvas de luz, em blocos inteiros. Cada pixel do Canvas vale `scale` pixels do mapa. */
type Region = { rect: Rect; scale: number }
export type Area = {
    rect: Rect
    canvases: (HTMLCanvasElement | undefined)[]
    /** Recorte dos Canvas correspondente a `rect`. */
    from: Rect
    scale: number
    /** Mapa → Canvas: canto do trecho guardado. */
    corner: [number, number]
    /** Blocos repintados nesta chamada. */
    painted: string[]
    /** Bordas do recorte que mudaram de lugar: a suavização não passa delas, então os pontos ao lado também mudam. */
    edges: Rect[]
    /** Os Canvas foram trocados e o conteúdo anterior, copiado. */
    moved: boolean
    /** Blocos calculados nesta chamada em resolução menor que a da tela, e os que chegaram a ela com a luz parada. */
    reduced: number
    refined: number
    /** Ainda há bloco em resolução reduzida: peça outro quadro. */
    pending: boolean
}
/** Pontos de luz em volta de um trecho que a suavização mistura ao ampliar o Canvas. */
const FILTER = 2
/** Trechos do mapa que mudam na tela quando estes mudam no Canvas de luz: a ampliação leva a mudança para dentro dos vizinhos. */
export const smoothed = (rects: readonly (readonly [number, number, number, number])[], scale: number) =>
    rects.map(([x, y, w, h]): Rect => [x - FILTER * scale, y - FILTER * scale, w + 2 * FILTER * scale, h + 2 * FILTER * scale])
/** Trechos do mapa que mudaram nesta chamada. */
export const paintedBoxes = ({ painted, edges, scale }: Pick<Area, "painted" | "edges" | "scale">) =>
    smoothed(
        [
            ...painted.map((id): Rect => {
                const [x, y] = id.split(":").map(Number)
                return [x, y, block, block]
            }),
            ...edges,
        ],
        scale,
    )
/** Lados de `a` que não são lados de `b`, sem espessura. */
function sides([x, y, w, h]: Rect, [bx, by, bw, bh]: Rect): Rect[] {
    const list: Rect[] = []
    if (x !== bx) list.push([x, y, 0, h])
    if (x + w !== bx + bw) list.push([x + w, y, 0, h])
    if (y !== by) list.push([x, y, w, 0])
    if (y + h !== by + bh) list.push([x, y + h, w, 0])
    return list
}
type Options = {
    width: number
    height: number
    layers: Layer[]
    /** Pontos de luz calculados por quadro. O que exceder sai em resolução menor e é refinado nos quadros seguintes. */
    budget: number
    /** Calcula os blocos do quadro em uma só passada, sem repetir as contas de cada parede por bloco. */
    single?: boolean
    /** Milissegundos por quadro: acima disso, o quadro seguinte calcula menos pontos. */
    limit?: number
    /** Identifica as fontes que alcançam o recorte; vazio quando não há o que calcular nele. */
    key: (rect: Rect) => string
    render: (rect: Rect, step: number) => Pixels
    /** Registra os Canvas na memória da mesa. */
    track?: Track
}

/** Rect que envolve os recortes. */
function around(rects: Rect[]): Rect {
    const left = Math.min(...rects.map((r) => r[0])),
        top = Math.min(...rects.map((r) => r[1]))
    return [left, top, Math.max(...rects.map((r) => r[0] + r[2])) - left, Math.max(...rects.map((r) => r[1] + r[3])) - top]
}

/**
 * Luz calculada por blocos do mapa e guardada em Canvas do tamanho do trecho visível. Usada pelo mestre e pelo jogador:
 * só os blocos cuja chave mudou são refeitos, em resolução reduzida quando passam do orçamento, e refinados depois que a
 * luz para.
 */
export function lightSurface({ width, height, layers, budget, single, limit, key: keyOf, render, track }: Options) {
    const blocks = new Map<string, { key: string; step: number }>()
    let canvases: (HTMLCanvasElement | undefined)[] = [],
        draft: HTMLCanvasElement | undefined,
        region: Region | undefined,
        /** Recorte entregue na última chamada. */
        shown: Rect | undefined,
        // Divisor do orçamento em aparelhos que passam do limite de tempo.
        pace = 1,
        held: Handle | undefined
    function weigh() {
        const bytes = [...canvases, draft].reduce((sum, canvas) => sum + (canvas ? canvas.width * canvas.height * 4 : 0), 0)
        if (held) held.resize(bytes)
        else held = track?.("light", bytes)
    }
    function release() {
        held?.release()
        held = undefined
        for (const canvas of [...canvases, draft]) if (canvas) canvas.width = canvas.height = 1
        canvases = []
        draft = region = shown = undefined
        blocks.clear()
    }
    function make({ fill }: Layer, { rect: [, , w, h], scale }: Region) {
        const canvas = document.createElement("canvas")
        canvas.width = Math.ceil(w / scale)
        canvas.height = Math.ceil(h / scale)
        if (fill) {
            const ctx = canvas.getContext("2d")!
            ctx.fillStyle = fill
            ctx.fillRect(0, 0, canvas.width, canvas.height)
        }
        return canvas
    }
    /** Leva os Canvas para outro trecho ou escala e aproveita os blocos já calculados. */
    function place(next: Region) {
        const [x, y, w, h] = next.rect,
            { scale } = next,
            before = region
        canvases = layers.map((layer, i) => {
            const old = canvases[i]
            if (!old && !layer.fill) return
            const canvas = make(layer, next)
            if (old && before) {
                const [ox, oy, ow, oh] = before.rect,
                    from = before.scale,
                    ctx = canvas.getContext("2d")!,
                    to: Rect = [(ox - x) / scale, (oy - y) / scale, ow / scale, oh / scale]
                if (layer.alpha) ctx.clearRect(...to)
                ctx.drawImage(old, 0, 0, ow / from, oh / from, ...to)
                old.width = old.height = 1
            }
            return canvas
        })
        for (const [id, done] of blocks) {
            const [bx, by] = id.split(":").map(Number)
            if (bx < x || by < y || bx >= x + w || by >= y + h) blocks.delete(id)
            else done.step = Math.max(done.step, scale)
        }
        region = next
    }
    function paint(area: Region, jobs: Job[], step: number) {
        const {
                rect: [left, top, width, height],
                scale,
            } = area,
            passes = (single ? [around(jobs.map((j) => j.rect))] : jobs.map((j) => j.rect)).map((rect) => ({ rect, ...render(rect, step) }))
        for (const [i, layer] of layers.entries()) {
            const used = passes.some((p) => p.layers[i])
            if (!used && !canvases[i]) continue
            const target = (canvases[i] ??= make(layer, area)).getContext("2d")!
            const clear = () => {
                for (const { rect } of jobs)
                    target.clearRect((rect[0] - left) / scale, (rect[1] - top) / scale, rect[2] / scale, rect[3] / scale)
            }
            if (!used) {
                clear()
                continue
            }
            let to = target
            // Numa passada só, o recorte também cobre blocos que não mudaram: só os alterados saem do rascunho.
            const direct = step === scale && (!single || jobs.length === 1)
            if (!direct) {
                // Um só rascunho reduzido por quadro: copiar um canvas por bloco travava o arraste de uma luz.
                draft ??= document.createElement("canvas")
                const w = Math.ceil(width / step),
                    h = Math.ceil(height / step)
                if (draft.width !== w) draft.width = w
                if (draft.height !== h) draft.height = h
                to = draft.getContext("2d", { willReadFrequently: true })!
            }
            for (const { rect, layers, width: w, height: h } of passes) {
                const data = layers[i],
                    x = (rect[0] - left) / step,
                    y = (rect[1] - top) / step
                if (data) to.putImageData(new ImageData(data, w, h), x, y)
                else to.clearRect(x, y, w, h)
            }
            if (direct) continue
            if (layer.alpha) clear()
            for (const { rect } of jobs) {
                const x = rect[0] - left,
                    y = rect[1] - top,
                    [, , w, h] = rect
                target.drawImage(draft!, x / step, y / step, w / step, h / step, x / scale, y / scale, w / scale, h / scale)
            }
        }
        for (const { id, key } of jobs) blocks.set(id, { key, step })
    }
    /** Atualiza a luz do trecho visível. Sem retorno quando o mapa está fora da tela. */
    function update({ camera: c, view }: Pick<Frame, "camera" | "view">): Area | undefined {
        const start = (offset: number) => Math.max(0, Math.floor(-offset / c.zoom / block) * block),
            left = start(c.x),
            top = start(c.y),
            right = Math.min(width, Math.ceil((view.width - c.x) / c.zoom / block) * block),
            bottom = Math.min(height, Math.ceil((view.height - c.y) / c.zoom / block) * block)
        if (right <= left || bottom <= top) return
        let want = c.zoom <= 0.25 ? 4 : c.zoom <= 0.5 ? 2 : 1
        while (((right - left) / want) * ((bottom - top) / want) > surface) want *= 2
        const held = region?.scale === want ? region.rect : undefined
        const fits = held && left >= held[0] && top >= held[1] && right <= held[0] + held[2] && bottom <= held[1] + held[3]
        if (!fits) place({ rect: [left, top, right - left, bottom - top], scale: want })
        const area = region!,
            [ox, oy] = area.rect,
            cost = (step: number) => (block / step) ** 2,
            points = (jobs: Job[], step: number) => {
                if (!single || !jobs.length) return jobs.length * cost(step)
                const [, , w, h] = around(jobs.map((j) => j.rect))
                return (w * h) / step ** 2
            }
        const changed: Job[] = [],
            coarse: Job[] = [],
            painted: string[] = []
        for (let y = top; y < bottom; y += block)
            for (let x = left; x < right; x += block) {
                const id = `${x}:${y}`,
                    rect: Rect = [x, y, Math.min(block, width - x), Math.min(block, height - y)],
                    key = keyOf(rect),
                    done = blocks.get(id),
                    job = { id, key, rect }
                if (key !== (done?.key ?? "")) {
                    if (key) changed.push(job)
                    else {
                        for (const [i, { fill }] of layers.entries()) {
                            const ctx = canvases[i]?.getContext("2d"),
                                to: Rect = [(x - ox) / want, (y - oy) / want, rect[2] / want, rect[3] / want]
                            if (!ctx) continue
                            if (fill) {
                                ctx.fillStyle = fill
                                ctx.fillRect(...to)
                            } else ctx.clearRect(...to)
                        }
                        blocks.delete(id)
                        painted.push(id)
                    }
                } else if (done && done.step > want) coarse.push(job)
            }
        const allowed = budget / pace
        let step = want
        while (step < coarsest && points(changed, step) > allowed) step *= 2
        // Com a luz em movimento, o próximo quadro troca estes blocos de novo: refine só depois que ela parar.
        const refined: Job[] = []
        if (!changed.length)
            for (const job of coarse) if (!refined.length || points([...refined, job], want) <= allowed) refined.push(job)
        const began = limit ? performance.now() : 0
        if (changed.length) paint(area, changed, step)
        if (refined.length) paint(area, refined, want)
        if (limit && (changed.length || refined.length)) {
            const spent = performance.now() - began
            if (spent > limit) pace = Math.min(64, pace * 2)
            else if (spent < limit / 4) pace = Math.max(1, pace / 2)
        }
        for (const { id } of [...changed, ...refined]) painted.push(id)
        if (!fits || changed.length || refined.length) weigh()
        const rect: Rect = [left, top, right - left, bottom - top],
            edges = shown ? [...sides(shown, rect), ...sides(rect, shown)] : []
        shown = rect
        return {
            rect,
            canvases,
            from: [(left - ox) / want, (top - oy) / want, (right - left) / want, (bottom - top) / want],
            scale: want,
            corner: [ox, oy],
            painted,
            edges,
            moved: !fits,
            reduced: step > want ? changed.length : 0,
            refined: refined.length,
            pending: step > want || refined.length < coarse.length,
        }
    }
    return { update, release }
}
