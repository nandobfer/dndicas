/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { classicCore } from "@/features/campaigns/engine/classic"
import type { Composed, ComposeScene } from "@/features/campaigns/maps/composition"
import { damageLog, type Change } from "@/features/campaigns/maps/invalidation"
import { createRenderer, type Frame } from "@/features/campaigns/maps/renderer"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { lightSurface, paintedBoxes, type Area } from "@/features/campaigns/vision/light-surface"

type Rect = [number, number, number, number]
type State = { sx: number; sy: number; tx: number; ty: number; clip?: Rect[]; fillStyle: string; globalCompositeOperation: string }
const inks: Record<string, number> = { "#0b1322": 1, sombra: 0.1 }
const contents = new WeakMap<HTMLCanvasElement, { width: number; height: number; values: Float64Array }>()
/** O conteúdo de um Canvas: um tom por ponto. Trocar o tamanho apaga tudo. */
function valuesOf(canvas: HTMLCanvasElement) {
    const { width, height } = canvas
    let found = contents.get(canvas)
    if (!found || found.width !== width || found.height !== height) contents.set(canvas, (found = { width, height, values: new Float64Array(width * height) }))
    return found.values
}
/** Contexto que amplia imagens com interpolação bilinear, presa ao recorte da origem, como o navegador. */
function smoothContext(canvas: HTMLCanvasElement) {
    let state: State = { sx: 1, sy: 1, tx: 0, ty: 0, fillStyle: "", globalCompositeOperation: "source-over" },
        path: Rect[] = []
    const stack: State[] = []
    const within = ([x, y, w, h]: Rect, px: number, py: number) => px >= x && px < x + w && py >= y && py < y + h
    function each(rect: Rect, tone: (x: number, y: number) => number) {
        const values = valuesOf(canvas)
        for (let row = 0; row < canvas.height; row++)
            for (let col = 0; col < canvas.width; col++) {
                const x = (col + 0.5 - state.tx) / state.sx,
                    y = (row + 0.5 - state.ty) / state.sy
                if (!within(rect, x, y) || (state.clip && !state.clip.some((r) => within(r, col + 0.5, row + 0.5)))) continue
                const at = row * canvas.width + col,
                    next = tone(x, y)
                values[at] = state.globalCompositeOperation === "multiply" ? values[at] * next : next
            }
    }
    const ctx = {
        save: () => void stack.push({ ...state }),
        restore: () => void (state = stack.pop() ?? state),
        setTransform: (sx: number, _b: number, _c: number, sy: number, tx: number, ty: number) => void Object.assign(state, { sx, sy, tx, ty }),
        translate: (x: number, y: number) => void Object.assign(state, { tx: state.tx + x * state.sx, ty: state.ty + y * state.sy }),
        scale: (x: number, y: number) => void Object.assign(state, { sx: state.sx * x, sy: state.sy * y }),
        beginPath: () => void (path = []),
        rect: (...rect: Rect) => void path.push(rect),
        clip: () => void (state.clip = path),
        fillRect: (...rect: Rect) => each(rect, () => inks[state.fillStyle]),
        clearRect: (...rect: Rect) => each(rect, () => 0),
        putImageData({ data, width, height }: ImageData, x: number, y: number) {
            const values = valuesOf(canvas)
            for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) values[(y + row) * canvas.width + x + col] = data[(row * width + col) * 4] / 255
        },
        drawImage(source: HTMLCanvasElement, ...n: number[]) {
            const from = valuesOf(source).slice()
            if (n.length === 2) {
                const values = valuesOf(canvas)
                for (let row = 0; row < canvas.height; row++)
                    for (let col = 0; col < canvas.width; col++) {
                        const x = col - n[0],
                            y = row - n[1]
                        values[row * canvas.width + col] = x >= 0 && y >= 0 && x < canvas.width && y < canvas.height ? from[y * canvas.width + x] : 0
                    }
                return
            }
            const [sx, sy, sw, sh, dx, dy, dw, dh] = n,
                pick = (x: number, y: number) => from[Math.min(sy + sh - 1, Math.max(sy, y)) * source.width + Math.min(sx + sw - 1, Math.max(sx, x))]
            each([dx, dy, dw, dh], (x, y) => {
                const u = sx + ((x - dx) / dw) * sw - 0.5,
                    v = sy + ((y - dy) / dh) * sh - 0.5,
                    [i, j] = [Math.floor(u), Math.floor(v)],
                    [a, b] = [u - i, v - j]
                return (1 - b) * ((1 - a) * pick(i, j) + a * pick(i + 1, j)) + b * ((1 - a) * pick(i, j + 1) + a * pick(i + 1, j + 1))
            })
        },
    }
    for (const key of ["fillStyle", "globalCompositeOperation"] as const) Object.defineProperty(ctx, key, { get: () => state[key], set: (value: string) => void (state[key] = value) })
    return ctx
}
beforeEach(() => {
    vi.stubGlobal("devicePixelRatio", 1)
    vi.stubGlobal("ImageData", class {
        constructor(public data: Uint8ClampedArray, public width: number, public height: number) {}
    })
    const contexts = new WeakMap<HTMLCanvasElement, object>()
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
        if (!contexts.has(this)) contexts.set(this, smoothContext(this))
        return contexts.get(this) as never
    })
})
afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})

/** Dois blocos vizinhos, com a divisa em x = 256. Só a coluna encostada nela tem outro tom. */
const map = { width: 512, height: 256 }
type Tones = [left: number, right: number]
function table(tones: Tones, compose?: { open: () => ComposeScene }) {
    const back = document.createElement("canvas"),
        renderer = createRenderer(document.createElement("canvas"), { back, compose }),
        light = lightSurface({
            ...map,
            layers: [{ fill: "sombra" }],
            budget: Infinity,
            key: ([x]) => `${tones[x / 256]}`,
            render: ([x, , w, h]) => {
                const data = new Uint8ClampedArray(w * h * 4).fill(60),
                    column = x ? 0 : w - 1
                for (let row = 0; row < h; row++) data[(row * w + column) * 4] = tones[x / 256]
                return { width: w, height: h, layers: [data] }
            },
        })
    let area: Area | undefined
    renderer.register(
        "vision",
        (ctx) => {
            ctx.globalCompositeOperation = "multiply"
            ctx.drawImage(area!.canvases[0]!, ...area!.from, ...area!.rect)
        },
        (frame) => {
            area = light.update(frame)
            return { boxes: paintedBoxes(area!) }
        },
    )
    return { renderer, tones: () => [...valuesOf(back)] }
}
const at = (x: number): Frame => ({
    camera: { x, y: 0, zoom: 16 }, grid: { ...initialGrid, enabled: false }, tool: "move", pointer: { x: 0, y: 0 }, free: false, selected: false,
    view: { width: 240, height: 16 }, map,
})
function session(tones: Tones) {
    const done: Composed[][] = [],
        planner = {},
        scene: ComposeScene = { begin: () => planner, holds: () => true, plan: classicCore.compose.plan, done: (_a, _b, surfaces) => void done.push([...surfaces]), interrupt() {}, close() {} },
        mesa = table(tones, { open: () => scene }),
        log = damageLog()
    return (x: number, change: Change | undefined) => {
        log.add(change)
        mesa.renderer.draw(at(x), log.take())
        const reference = table([...tones])
        reference.renderer.draw(at(x))
        const expected = reference.tones()
        expect(Math.max(...mesa.tones().map((tone, i) => Math.abs(tone - expected[i])))).toBeLessThan(1e-9)
        return done.at(-1)![0]
    }
}

it("com o mapa ampliado, a luz que muda em um bloco não deixa emenda no vizinho", () => {
    const tones: Tones = [200, 100],
        step = session(tones)
    step(-246 * 16, undefined)
    tones[1] = 250
    expect(step(-246 * 16, "described").full).toBe(false)
})
it("um bloco já calculado que entra ou sai da tela não deixa emenda na borda antiga", () => {
    const step = session([200, 100])
    step(-246 * 16, undefined)
    // A tela termina a 1 px da divisa: o vizinho sai do recorte e volta com o próximo passo.
    expect(step(-3855, "camera").full).toBe(false)
    expect(step(-3859, "camera").full).toBe(false)
    expect(step(-3855, "camera").full).toBe(false)
})
