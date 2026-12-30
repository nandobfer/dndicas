/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { classicCore } from "@/features/campaigns/engine/classic"
import { createSurface, type Composed, type ComposeScene } from "@/features/campaigns/maps/composition"
import { damageLog, type Box, type Change } from "@/features/campaigns/maps/invalidation"
import { createRenderer, type Frame } from "@/features/campaigns/maps/renderer"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { pixelCanvas } from "./pixel-canvas"

beforeEach(() => vi.stubGlobal("devicePixelRatio", 1))
afterEach(() => vi.unstubAllGlobals())

type Piece = { id: string; box: Box; color: string }
type Content = { ground: Piece[]; tokens: Piece[]; cover: string }
const start: Content = {
    ground: [{ id: "a", box: [2, 2, 14, 9], color: "terra" }, { id: "b", box: [20, 12, 30, 20], color: "água" }],
    tokens: [{ id: "t", box: [10, 8, 6, 6], color: "peça" }, { id: "u", box: [13, 10, 6, 6], color: "outra" }],
    cover: "véu",
}
const view = (over: Partial<Frame> = {}): Frame => ({
    camera: { x: 0, y: 0, zoom: 1 },
    grid: { ...initialGrid, enabled: false },
    tool: "move",
    pointer: { x: 0, y: 0 },
    free: false,
    selected: false,
    view: { width: 48, height: 32 },
    map: { width: 60, height: 40 },
    ...over,
})
/** Uma mesa sobre pixels de mentira. Sem `compose`, é o desenho completo de sempre. */
function table(content: Content, compose?: { open: () => ComposeScene }) {
    const front = pixelCanvas(),
        back = pixelCanvas(),
        renderer = createRenderer(front.canvas, { back: back.canvas, compose }),
        trace = (list: Piece[]) => ({ traces: list.map(({ id, box, color }) => ({ id, parts: [color, ...box], box: () => box })) }),
        fill = (ctx: CanvasRenderingContext2D, list: Piece[]) => {
            for (const { box, color } of list) {
                ctx.fillStyle = color
                ctx.fillRect(...box)
            }
        }
    renderer.register("terrain", (ctx) => fill(ctx, content.ground), () => trace(content.ground))
    renderer.register("tokens", (ctx) => fill(ctx, content.tokens), () => trace(content.tokens))
    renderer.register("mask", (ctx) => fill(ctx, [{ id: "", box: [30, 0, 30, 40], color: content.cover }]), () => ({}))
    return { renderer, front, back, pixels: () => ({ back: back.pixels(), front: front.pixels() }) }
}
function composed() {
    const done: Composed[][] = []
    let planner: object | undefined = {}
    const scene: ComposeScene = {
        begin: vi.fn(() => planner),
        holds: () => true,
        plan: (before, now, dirty) => classicCore.compose.plan(before, now, dirty),
        done: (_ms, _waited, surfaces) => void done.push([...surfaces]),
        interrupt: vi.fn(),
        close: vi.fn(),
    }
    const content = structuredClone(start),
        log = damageLog(),
        mesa = table(content, { open: () => scene })
    let last = view()
    return {
        ...mesa,
        content,
        scene,
        done,
        swap: (next?: object) => void (planner = next),
        /** Desenha o quadro e exige o mesmo resultado de uma mesa aberta agora e pintada inteira. */
        step(change: Change | undefined, over: Partial<Frame> = {}) {
            last = { ...last, ...over }
            log.add(change)
            mesa.renderer.draw(last, log.take())
            const reference = table(content)
            reference.renderer.draw(last)
            expect(mesa.pixels()).toEqual(reference.pixels())
            return done.at(-1)
        },
    }
}

describe("composição incremental igual ao desenho completo", () => {
    it("anda com a câmera em todas as direções, volta à origem e aproveita o que continua na tela", () => {
        const { step, front, back } = composed()
        step(undefined)
        for (const [x, y] of [[5, 0], [5, 4], [-3, -6], [-4, 2], [0, 0]]) {
            const [ground, top] = step("camera", { camera: { x, y, zoom: 1 } })!
            expect([ground.full, top.full]).toEqual([false, false])
            expect(ground.reused).toBeGreaterThan(0)
        }
        expect([front.copies(), back.copies()]).toEqual([5, 5])
    })
    it("informa a hora em que o quadro foi pedido, e não a do desenho", () => {
        const { renderer, scene } = composed(),
            done = vi.spyOn(scene, "done"),
            asked = performance.now() - 50
        renderer.draw(view(), undefined, asked)
        expect(done).toHaveBeenCalledExactlyOnceWith(expect.any(Number), expect.any(Number), expect.any(Array), asked)
        expect(done.mock.calls[0][1]).toBeGreaterThanOrEqual(50)
    })
    it("deslocamento fracionário, maior do que a tela ou com outro zoom refaz tudo", () => {
        const { step, front } = composed()
        step(undefined)
        for (const camera of [{ x: 0.5, y: 0, zoom: 1 }, { x: 90, y: 0, zoom: 1 }, { x: 90, y: 0, zoom: 2 }, { x: 0, y: 0, zoom: 1 }])
            expect(step("camera", { camera })!.every(({ full }) => full)).toBe(true)
        expect(front.copies()).toBe(0)
    })
    it("em tela densa, anda em pixels físicos: meio pixel de CSS ainda é inteiro", () => {
        vi.stubGlobal("devicePixelRatio", 2)
        const { step } = composed()
        step(undefined)
        expect(step("camera", { camera: { x: 1.5, y: -0.5, zoom: 1 } })!.some(({ full }) => full)).toBe(false)
        expect(step("camera", { camera: { x: 1.75, y: -0.5, zoom: 1 } })!.every(({ full }) => full)).toBe(true)
    })
    it("move, troca de ordem, cria e remove peças sem rastro e sem tocar no fundo", () => {
        const { step, content } = composed()
        step(undefined)
        content.tokens[0] = { ...content.tokens[0], box: [22, 15, 6, 6] }
        const [ground, top] = step("described")!
        expect(ground).toMatchObject({ full: false, regions: 0 })
        expect(top.full).toBe(false)
        content.tokens.reverse()
        step("described")
        content.tokens.push({ id: "v", box: [25, 17, 4, 4], color: "nova" })
        step("described")
        content.tokens.shift()
        step("described")
    })
    it("anda com a câmera e com uma peça no mesmo quadro", () => {
        const { step, content } = composed()
        step(undefined)
        content.tokens[1] = { ...content.tokens[1], box: [2, 20, 6, 6] }
        expect(step("described", { camera: { x: -4, y: 3, zoom: 1 } })!.some(({ full }) => full)).toBe(false)
    })
    it("região nova do mapa refaz só ela, e redimensionar refaz tudo", () => {
        const { step, content } = composed()
        step(undefined)
        content.ground[0].color = "nítida"
        expect(step({ surface: "back", boxes: [[2, 2, 14, 9]] })![0].full).toBe(false)
        expect(step("camera", { view: { width: 40, height: 30 } })!.every(({ full }) => full)).toBe(true)
    })
    it("conteúdo sem descrição refaz a superfície inteira, mas não quando só a câmera anda", () => {
        const { step, renderer, done } = composed()
        step(undefined)
        renderer.register("self", () => {})
        expect(step("described")!.map(({ full }) => full)).toEqual([false, true])
        expect(step("camera", { camera: { x: 3, y: 0, zoom: 1 } })!.map(({ full }) => full)).toEqual([false, false])
        expect(done).toHaveLength(3)
    })
})

describe("recuperação da composição", () => {
    it("um quadro interrompido por erro nunca é aproveitado", () => {
        const { step, renderer, content } = composed()
        step(undefined)
        let broken = true
        renderer.register("tokens", () => {
            if (broken) throw Error("camada")
        }, () => ({}))
        expect(() => renderer.draw(view({ camera: { x: 4, y: 0, zoom: 1 } }), damageLog().take())).toThrow("camada")
        broken = false
        // Longe da faixa que o quadro interrompido refazia: um recorte esquecido aberto deixaria a peça de fora.
        content.tokens[0] = { ...content.tokens[0], box: [30, 20, 6, 6] }
        expect(step("camera", { camera: { x: 4, y: 0, zoom: 1 } })!.every(({ full }) => full)).toBe(true)
    })
    it("trocar de motor, ou perder o Canvas, refaz tudo uma vez", () => {
        const { step, swap, renderer } = composed()
        step(undefined)
        swap({})
        expect(step("camera")!.every(({ full }) => full)).toBe(true)
        expect(step("camera")!.some(({ full }) => full)).toBe(false)
        renderer.reset()
        expect(step("camera")!.every(({ full }) => full)).toBe(true)
        swap(undefined)
        expect(step("camera")!.every(({ full }) => full)).toBe(true)
    })
    it("mudou no clássico: a volta ao Rust não mostra o conteúdo antigo", () => {
        const { step, swap, content } = composed(),
            planner = {}
        swap(planner)
        step(undefined)
        swap(undefined)
        content.tokens[0] = { ...content.tokens[0], box: [30, 20, 6, 6] }
        step("described")
        swap(planner)
        step("camera")
        content.tokens[0] = { ...content.tokens[0], box: [4, 20, 6, 6] }
        expect(step("described")![1].full).toBe(false)
    })
    it("o vídeo refaz só o fundo, sem gastar o pedido que estava esperando", () => {
        const { step, renderer, pixels, content } = composed()
        step(undefined)
        const before = pixels().front
        content.tokens[0] = { ...content.tokens[0], box: [30, 20, 6, 6] }
        renderer.drawBack(view())
        expect(pixels().front).toEqual(before)
        step("described")
    })
    it("fecha a composição junto com o mapa", () => {
        const { renderer, scene } = composed()
        renderer.interrupt()
        renderer.destroy()
        expect(scene.interrupt).toHaveBeenCalledOnce()
        expect(scene.close).toHaveBeenCalledOnce()
    })
})

it("sem quadro anterior, ou depois de descartá-lo, o plano é nulo", () => {
    const { canvas } = pixelCanvas(),
        plan = vi.fn(),
        surface = createSurface(canvas.getContext("2d")!, canvas, false)
    expect(surface.plan(view(), [], plan)).toBeNull()
    surface.paint(view(), () => {})
    surface.reset()
    expect(surface.plan(view(), [], plan)).toBeNull()
    expect(plan).not.toHaveBeenCalled()
})
