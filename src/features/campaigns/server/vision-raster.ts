import { falloff } from "../vision/perception"
import { fieldOf, sample } from "../vision/geometry"
import type { Point } from "../maps/geometry"
import type { Segment } from "../barriers/schema"

/** Recorte em pixels inteiros do mapa: `[x, y, largura, altura]`. */
export type Rect = [number, number, number, number]
/** Pixels RGB do mapa publicado, iguais aos devolvidos por `pixels()`. */
export type RasterImage = { data: Uint8Array; info: { width: number; height: number } }
export type Prepared = { mask: Uint8Array; channels: Float32Array }
type Raster = (left: number, top: number, width: number, height: number, visit: (i: number, r2: number) => void, step?: number) => void
/** O que a rasterização lê de uma perspectiva: a da sala ou a reconstruída em um worker. */
export type RasterView = {
    base: number
    tone: number[]
    observers: { raster: Raster; dark?: number }[]
    lights: { raster: Raster; origin: Point; radius: number; bright: number; power: number; color: number[] }[]
}
type Cone = { origin: Point; radius: number; direction: number; angle: number; segments: Segment[] }
/** Perspectiva como dados simples, para atravessar `postMessage`. Só contém o que a própria perspectiva já recorta. */
export type RasterScene = {
    base: number
    tone: number[]
    observers: (Cone & { dark: number })[]
    lights: (Cone & { bright: number; power: number; color: number[] })[]
}
type ConeSource = { origin: Point; radius: number; direction: number; angle: number; segments(): Segment[] }
export type SceneSource = {
    base: number
    tone: number[]
    observers: (ConeSource & { dark: number })[]
    lights: (ConeSource & { bright: number; power: number; color: number[] })[]
}
const cone = ({ origin, radius, direction, angle, segments }: ConeSource): Cone => ({ origin, radius, direction, angle, segments: segments() })
const scenes = new WeakMap<object, RasterScene>()
export function sceneOf(view: SceneSource): RasterScene {
    let scene = scenes.get(view)
    if (!scene) {
        scene = {
            base: view.base,
            tone: view.tone,
            observers: view.observers.map((o) => ({ ...cone(o), dark: o.dark })),
            lights: view.lights.map((l) => ({ ...cone(l), bright: l.bright, power: l.power, color: l.color })),
        }
        scenes.set(view, scene)
    }
    return scene
}
export function hydrate(scene: RasterScene): RasterView {
    const make = (c: Cone) => fieldOf(c.origin, c.radius, c.direction, c.angle, c.segments)
    return {
        base: scene.base,
        tone: scene.tone,
        observers: scene.observers.map((o) => ({ ...make(o), dark: o.dark })),
        lights: scene.lights.map((l) => ({ ...make(l), bright: l.bright, power: l.power, color: l.color })),
    }
}
/** Tamanho da grade reduzida de um recorte. */
export function reduced([, , width, height]: Rect, step: number) {
    return { width: Math.ceil(width / step), height: Math.ceil(height / step) }
}
export function rasterVisibility(view: RasterView, rect: Rect, step = 1): Prepared {
    const [x, y, width, height] = rect,
        size = reduced(rect, step),
        n = size.width * size.height,
        mask = new Uint8Array(n),
        { base } = view
    for (const o of view.observers)
        o.raster(
            x,
            y,
            width,
            height,
            (i, d) => {
                if (o.dark && d <= o.dark * o.dark) mask[i] = 2
                else if (!mask[i]) mask[i] = 1
            },
            step,
        )
    const channels = new Float32Array(n * 5)
    for (const l of view.lights) {
        if (
            l.origin.x + l.radius < x ||
            l.origin.y + l.radius < y ||
            l.origin.x - l.radius >= x + width ||
            l.origin.y - l.radius >= y + height
        )
            continue
        l.raster(
            x,
            y,
            width,
            height,
            (i, d) => {
                if (!mask[i]) return
                const w = l.power * falloff(Math.sqrt(d), l.bright, l.radius),
                    k = i * 5
                channels[k] += w * l.color[0]
                channels[k + 1] += w * l.color[1]
                channels[k + 2] += w * l.color[2]
                channels[k + 3] += w
                channels[k + 4] = Math.max(channels[k + 4], w)
            },
            step,
        )
    }
    if (!base) for (let i = 0; i < n; i++) if (mask[i] === 1 && !channels[i * 5 + 3]) mask[i] = 0
    return { mask, channels }
}
/**
 * Recorte RGBA da perspectiva: cor e alfa zerados fora da visão. Com `allowed`, só os pontos opacos
 * do recorte confirmado (mesma grade) podem aparecer.
 */
export function cropRaw(image: RasterImage, view: RasterView, rect: Rect, step = 1, allowed?: Uint8Array, prepared?: Prepared) {
    const [x, y, width, height] = rect,
        size = reduced(rect, step)
    const { mask, channels } = prepared ?? rasterVisibility(view, rect, step)
    const data = Buffer.alloc(size.width * size.height * 4),
        { base, tone } = view,
        source = image.data,
        stride = image.info.width
    let any = false
    for (let index = 0; index < mask.length; index++) {
        const m = mask[index],
            offset = index * 5,
            end = index * 4
        if (!m || (allowed && !allowed[end + 3])) continue
        const weight = channels[offset + 3] + base,
            row = sample(Math.floor(index / size.width), step, height),
            column = sample(index % size.width, step, width)
        const start = ((y + row) * stride + x + column) * 3
        any = true
        if (!weight)
            data[end] =
                data[end + 1] =
                data[end + 2] =
                    Math.round((source[start] * 0.299 + source[start + 1] * 0.587 + source[start + 2] * 0.114) * 0.45)
        else {
            const v = (m === 2 ? 1 : Math.max(0.1, base, channels[offset + 4])) / weight
            for (let k = 0; k < 3; k++) data[end + k] = Math.round(source[start + k] * (channels[offset + k] + tone[k] * base) * v)
        }
        data[end + 3] = 255
    }
    return { any, data, ...size }
}
/**
 * Prévia de luz de uma região em resolução reduzida. Devolve só a caixa dos pontos que mudaram em
 * relação ao recorte confirmado (sem mudança: `null`); nenhum ponto fora do confirmado fica opaco.
 */
export function previewRegion(image: RasterImage, view: RasterView, next: RasterView, rect: Rect, step: number) {
    const confirmed = cropRaw(image, view, rect, step),
        lit = cropRaw(image, next, rect, step, confirmed.data),
        { width } = lit
    let left = Infinity,
        top = Infinity,
        right = -1,
        bottom = -1
    for (let i = 0; i < lit.data.length; i += 4)
        if (
            lit.data[i] !== confirmed.data[i] ||
            lit.data[i + 1] !== confirmed.data[i + 1] ||
            lit.data[i + 2] !== confirmed.data[i + 2] ||
            lit.data[i + 3] !== confirmed.data[i + 3]
        ) {
            const p = i / 4,
                column = p % width,
                row = Math.floor(p / width)
            left = Math.min(left, column)
            right = Math.max(right, column)
            top = Math.min(top, row)
            bottom = Math.max(bottom, row)
        }
    if (right < 0) return null
    const w = right - left + 1,
        h = bottom - top + 1,
        data = Buffer.alloc(w * h * 4)
    let any = false
    for (let row = 0; row < h; row++) {
        const from = ((top + row) * width + left) * 4
        lit.data.copy(data, row * w * 4, from, from + w * 4)
    }
    for (let i = 3; i < data.length && !any; i += 4) any = data[i] !== 0
    const [x, y, fullWidth, fullHeight] = rect
    const region: Rect = [
        x + left * step,
        y + top * step,
        Math.min((right + 1) * step, fullWidth) - left * step,
        Math.min((bottom + 1) * step, fullHeight) - top * step,
    ]
    return { rect: region, any, data, width: w, height: h }
}
/** Orçamento de área (pixels do mapa) acima do qual a prévia usa a grade mais grossa. */
export const PREVIEW_AREA_BUDGET = 256 * 256 * 4
export function previewStep(area: number) {
    return area > PREVIEW_AREA_BUDGET ? 4 : 2
}
