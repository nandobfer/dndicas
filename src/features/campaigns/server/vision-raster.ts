import { reduced, type Rect } from "../vision/light-channels"
import { maskRaw as shared, rasterVisibility, type Prepared, type RasterView } from "../vision/raster"
import { fieldOf } from "../vision/geometry"
import type { Point } from "../maps/geometry"
import type { Segment } from "../barriers/schema"

export { reduced, rasterVisibility, type Rect, type Prepared, type RasterView }
const bytes = (data: Uint8ClampedArray) => Buffer.from(data.buffer, data.byteOffset, data.byteLength)
/** A máscara compartilhada, em `Buffer` para o WebP. */
export function maskRaw(...args: Parameters<typeof shared>) {
    const result = shared(...args)
    return { ...result, data: bytes(result.data), night: result.night && bytes(result.night) }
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
/**
 * Prévia de luz de uma região em resolução reduzida. Devolve só a caixa dos pontos que mudaram em
 * relação à máscara confirmada (sem mudança: `null`); nenhum ponto fora da confirmada fica opaco.
 */
export function previewRegion(view: RasterView, next: RasterView, rect: Rect, step: number) {
    const confirmed = maskRaw(view, rect, step),
        lit = maskRaw(next, rect, step, confirmed.data),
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
            lit.data[i + 3] !== confirmed.data[i + 3] ||
            lit.night?.[i + 3] !== confirmed.night?.[i + 3]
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
        h = bottom - top + 1
    const cut = (source: Buffer) => {
        const data = Buffer.alloc(w * h * 4)
        for (let row = 0; row < h; row++) {
            const from = ((top + row) * width + left) * 4
            source.copy(data, row * w * 4, from, from + w * 4)
        }
        return data
    }
    const opaque = (source: Buffer) => {
        for (let i = 3; i < source.length; i += 4) if (source[i]) return true
        return false
    }
    const data = cut(lit.data),
        dark = lit.night && cut(lit.night)
    const [x, y, fullWidth, fullHeight] = rect
    const region: Rect = [
        x + left * step,
        y + top * step,
        Math.min((right + 1) * step, fullWidth) - left * step,
        Math.min((bottom + 1) * step, fullHeight) - top * step,
    ]
    return { rect: region, any: opaque(data), data, night: dark && opaque(dark) ? dark : undefined, width: w, height: h }
}
/** Orçamento de área (pixels do mapa) acima do qual a prévia usa a grade mais grossa. */
export const PREVIEW_AREA_BUDGET = 256 * 256 * 4
export function previewStep(area: number) {
    return area > PREVIEW_AREA_BUDGET ? 4 : 2
}
