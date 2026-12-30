import type { Dimensions, Grid } from "./schema"
import { drawMap, type MapSource } from "./map-source"
import { createSurface, type ComposeScene, type Composed } from "./composition"
import { stage } from "../engine/frame-profiler"
import type { Stage } from "../engine/frame-context"
import { everything, traceBook, type Damages, type Description } from "./invalidation"
import {
    add,
    cellAtPoint,
    gridToWorld,
    handles,
    screenToWorld,
    snapToGrid,
    worldToGrid,
    worldToScreen,
    type Camera,
    type Point,
} from "./geometry"
export type Tool = "select" | "move" | "align" | "snap"
export type Frame = {
    camera: Camera
    grid: Grid
    tool: Tool
    pointer: Point
    free: boolean
    selected: boolean
    view: Dimensions
    map: Dimensions
    /** Teto da resolução interna (qualidade gráfica). Não participa de nenhuma coordenada. */
    density?: number
    /** Só o fundo é repintado: o que anda com o tempo fica como no último quadro inteiro. */
    ground?: boolean
}
// A luz do mestre (`vision`) altera só o mapa: grade, tokens e marcações ficam por cima dela.
const order = ["terrain", "vision", "objects", "tokens", "tools", "selection", "mask", "self"] as const
/** Etapa do trabalho de cada posição. Uma camada que faz outra coisa diz qual, com `stage`. */
const work: Record<(typeof order)[number], Stage> = { terrain: "map", vision: "light", objects: "tokens", tokens: "tokens", tools: "drawings", selection: "tokens", mask: "fog", self: "tokens" }
type Layer = (ctx: CanvasRenderingContext2D, frame: Frame) => void
/**
 * Parte lógica da camada: roda uma vez por quadro inteiro, na ordem das camadas e antes de qualquer pintura. Diz o que mudou. Sem ela, a
 * camada é refeita inteira a cada mudança que não seja só da câmera.
 */
type Describe = (frame: Frame) => Description
/** Camadas do mapa. As demais (grade, tokens e ferramentas) ficam no Canvas da frente e não dependem do vídeo. */
const ground = ["terrain", "vision"] as const
export type RendererOptions = {
    /** Canvas do mapa e da luz, atrás do principal. Sem ele, tudo é desenhado no principal. */
    back?: HTMLCanvasElement | null
    /** O mapa só aparece pela camada de visão: nada é desenhado antes de a máscara chegar. */
    veiled?: boolean
    /** Aproveita o quadro anterior. Sem ela, todo quadro é desenhado inteiro. */
    compose?: { open: () => ComposeScene }
}
export interface Renderer {
    /** `damages`: o que mudou desde o último quadro. `asked`: quando o quadro foi pedido, em `performance.now()`. */
    draw: (frame: Frame, damages?: Damages, asked?: number) => void
    /** Redesenha só o mapa e a luz (quadro novo do vídeo). */
    drawBack: (frame: Frame) => void
    load: (image: MapSource) => void
    register: (slot: (typeof order)[number], layer: Layer, describe?: Describe) => () => void
    /** O conteúdo dos Canvas se perdeu: o próximo quadro é inteiro. */
    reset: () => void
    /** O gesto em curso foi interrompido. */
    interrupt: () => void
    /** Esvazia os Canvas. O próximo desenho devolve o tamanho deles. */
    rest: () => void
    destroy: () => void
}
/** Pixels do Canvas por pixel de CSS, com o teto da qualidade e o da área. */
export const resolution = ({ view: v, density }: Pick<Frame, "view" | "density">) =>
    Math.min(devicePixelRatio || 1, density ?? Infinity, Math.sqrt(16000000 / (v.width * v.height)))
function drawGrid(ctx: CanvasRenderingContext2D, { camera: c, grid: g, view: v, map: m }: Frame) {
    if (!g.enabled || g.size * c.zoom < 3 || !g.opacity) return
    const corners = [0, v.width].flatMap((x) => [0, v.height].map((y) => worldToGrid(g, screenToWorld(c, { x, y }))))
    const low = (k: keyof Point) => Math.floor(Math.min(...corners.map((p) => p[k]))),
        high = (k: keyof Point) => Math.ceil(Math.max(...corners.map((p) => p[k])))
    const left = low("x"),
        right = high("x"),
        top = low("y"),
        bottom = high("y")
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, m.width, m.height)
    ctx.clip()
    ctx.translate(g.x, g.y)
    ctx.rotate((g.rotation * Math.PI) / 180)
    ctx.scale(g.size, g.size)
    ctx.beginPath()
    for (let x = left; x <= right; x++) {
        ctx.moveTo(x, top)
        ctx.lineTo(x, bottom)
    }
    for (let y = top; y <= bottom; y++) {
        ctx.moveTo(left, y)
        ctx.lineTo(right, y)
    }
    ctx.lineWidth = 1 / (c.zoom * g.size)
    ctx.globalAlpha = g.opacity
    ctx.strokeStyle = g.color
    ctx.stroke()
    ctx.restore()
}
function guides(ctx: CanvasRenderingContext2D, { camera: c, grid: g, tool, map, free, pointer }: Frame) {
    const to = (p: Point) => worldToScreen(c, gridToWorld(g, p))
    function line(a: Point, b: Point) {
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.stroke()
    }
    function dot(p: Point, color: string) {
        ctx.beginPath()
        ctx.arc(p.x, p.y, 8, 0, 2 * Math.PI)
        ctx.fillStyle = color
        ctx.fill()
        ctx.stroke()
    }
    ctx.lineWidth = 2
    ctx.strokeStyle = "#f8fafc"
    ctx.shadowColor = "#000"
    ctx.shadowBlur = 4
    if (tool === "snap") {
        const p = screenToWorld(c, pointer),
            cell = cellAtPoint(g, p)
        if (g.enabled) {
            ctx.beginPath()
            for (const [x, y] of [
                [0, 0],
                [1, 0],
                [1, 1],
                [0, 1],
            ]) {
                const a = to(add(cell, { x, y }))
                ctx.lineTo(a.x, a.y)
            }
            ctx.closePath()
            ctx.fillStyle = "#38bdf855"
            ctx.fill()
            ctx.stroke()
        }
        dot(worldToScreen(c, snapToGrid(g, p, free)), free ? "#fbbf24" : "#0284c7")
    }
    if (tool !== "align" || !g.enabled) return
    const list = handles(g, map, c),
        origin = list[0].at
    for (const h of list) {
        ctx.setLineDash(h.count > 4 ? [5, 5] : [])
        line(origin, h.at)
    }
    ctx.setLineDash([])
    for (let i = 1; i <= 4; i++) {
        const t = 8 / (c.zoom * g.size)
        line(to({ x: i, y: -t }), to({ x: i, y: t }))
        line(to({ y: i, x: -t }), to({ y: i, x: t }))
    }
    for (const h of list.reverse()) {
        dot(h.at, h.kind === "rotate" ? "#a855f7" : h.kind === "origin" ? "#e88a0a" : h.count === 4 ? "#2563eb" : "#059669")
        ctx.fillStyle = "white"
        ctx.font = "bold 12px sans-serif"
        if (h.kind !== "origin") ctx.fillText(h.kind === "rotate" ? "Girar" : `${h.count}`, h.at.x + 12, h.at.y + 5)
    }
}
export function createRenderer(canvas: HTMLCanvasElement, { back, veiled, compose }: RendererOptions = {}): Renderer {
    const front = canvas.getContext("2d"),
        behind = back?.getContext("2d", { alpha: false })
    if (!front || (back && !behind)) throw Error("Canvas indisponível")
    let image: MapSource | undefined,
        /** Quem planejou o último quadro. Outro motor não aproveita o que este deixou. */
        planner: object | undefined
    const layers = new Map<string, Map<Layer, { describe?: Describe; diff: ReturnType<typeof traceBook> }>>(),
        scene = behind ? compose?.open() : undefined,
        above = createSurface(front, canvas, !behind),
        below = behind && back ? createSurface(behind, back, true) : undefined
    function reset() {
        above.reset()
        below?.reset()
    }
    /** Coordenadas do mapa: o contexto chega em pixels de CSS. */
    function world(ctx: CanvasRenderingContext2D, { camera: c }: Frame, draw: () => void) {
        ctx.save()
        ctx.translate(c.x, c.y)
        ctx.scale(c.zoom, c.zoom)
        draw()
        ctx.restore()
    }
    function paint(ctx: CanvasRenderingContext2D, frame: Frame, slots: readonly (typeof order)[number][]) {
        for (const slot of slots) {
            if (slot === "objects") stage("grid", () => drawGrid(ctx, frame))
            for (const layer of layers.get(slot)?.keys() ?? []) {
                ctx.save()
                stage(work[slot], () => layer(ctx, frame))
                ctx.restore()
            }
        }
    }
    function map(ctx: CanvasRenderingContext2D, frame: Frame) {
        const shown = image
        if (shown && !veiled) stage("map", () => drawMap(ctx, shown, frame))
        paint(ctx, frame, ground)
    }
    function marks(ctx: CanvasRenderingContext2D, frame: Frame) {
        const { camera: c, map: m } = frame
        paint(ctx, frame, order.slice(ground.length))
        if (!frame.selected) return
        ctx.lineWidth = 2 / c.zoom
        ctx.strokeStyle = "#60a5fa"
        ctx.strokeRect(0, 0, m.width, m.height)
    }
    /** Atualiza o que cada camada mostra e, se houver quem planeje, soma o que mudou a `damages`. */
    function describe(frame: Frame, damages: Damages, comparing: boolean) {
        for (const slot of order) {
            const damage = damages[(ground as readonly string[]).includes(slot) ? "back" : "front"]
            for (const { describe, diff } of layers.get(slot)?.values() ?? []) {
                if (!describe) {
                    damage.full ||= damages.content
                    continue
                }
                const { full, boxes, traces } = stage(work[slot], () => describe(frame))
                if (!comparing) continue
                if (full) damage.full = true
                if (boxes) damage.boxes.push(...boxes)
                if (traces) damage.boxes.push(...diff(traces))
            }
        }
        // O vídeo anda sozinho: a parte aproveitada mostraria outro instante. As marcas do editor de mapa não descrevem o que pintam.
        if (image && "videoWidth" in image) damages.back.full = true
        if (frame.selected || frame.tool !== "move") damages.front.full = true
    }
    return {
        load(img) {
            image = img
        },
        register(slot, layer, describe) {
            const set = layers.get(slot) ?? new Map()
            layers.set(slot, set)
            set.set(layer, { describe, diff: traceBook() })
            return () => set.delete(layer)
        },
        reset,
        interrupt: () => scene?.interrupt(),
        rest() {
            reset()
            canvas.width = canvas.height = 1
            if (back) back.width = back.height = 1
        },
        destroy() {
            scene?.close()
            reset()
            image = undefined
            layers.clear()
            canvas.width = canvas.height = 1
            if (back) back.width = back.height = 1
        },
        drawBack(frame) {
            if (!behind || !below) return this.draw(frame)
            const measured = scene?.ground?.()
            let done = false
            try {
                stage("compose", () => below.paint(frame, () => world(behind, frame, () => map(behind, { ...frame, ground: true }))))
                done = true
            } finally {
                measured?.(done)
            }
        },
        draw(frame, damages = everything(), asked) {
            const measured = scene?.frame?.(frame.camera, asked),
                began = performance.now()
            try {
                const now = stage("plan", () => scene?.begin(above.moved(frame)))
                if (now !== planner) reset()
                planner = now
                stage("plan", () => describe(frame, damages, !!now))
                const planOf = (surface: typeof above, { full, boxes }: Damages["back"]) => (scene && now && !full ? stage("plan", () => surface.plan(frame, boxes, scene.plan)) : null)
                let backPlan = below ? planOf(below, damages.back) : null,
                    frontPlan = planOf(above, damages.front)
                // Falhou no meio da conta: nada do que ele planejou fica, nem o que já estava nos Canvas.
                if (now && !scene?.holds(now)) backPlan = frontPlan = null
                const composed: Composed[] = []
                if (behind && below) composed.push(stage("compose", () => below.paint(frame, () => world(behind, frame, () => map(behind, frame)), backPlan, damages.back.asked)))
                composed.push(
                    stage("compose", () =>
                        above.paint(
                            frame,
                            () => {
                                world(front, frame, () => {
                                    if (!behind) map(front, frame)
                                    marks(front, frame)
                                })
                                front.save()
                                guides(front, frame)
                                front.restore()
                            },
                            frontPlan,
                            damages.front.asked,
                        ),
                    ),
                )
                const ended = performance.now(),
                    askedAt = asked ?? began
                measured?.(composed)
                scene?.done(ended - began, ended - askedAt, composed, askedAt)
            } catch (error) {
                measured?.()
                reset()
                throw error
            }
        },
    }
}
