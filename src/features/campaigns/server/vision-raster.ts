import { lightChannels, reduced, type LightSource, type Raster, type Rect } from "../vision/light-channels"
import { fieldOf } from "../vision/geometry"
import type { Point } from "../maps/geometry"
import type { Segment } from "../barriers/schema"

export { reduced, type Rect }
export type Prepared = { mask: Uint8Array; channels: Float32Array }
/** O que a rasterização lê de uma perspectiva: a da sala ou a reconstruída em um worker. */
export type RasterView = {
    base: number
    tone: number[]
    observers: { raster: Raster; dark?: number }[]
    lights: LightSource[]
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
    const channels = lightChannels(view.lights, rect, step, mask)
    if (!base) for (let i = 0; i < n; i++) if (mask[i] === 1 && !channels[i * 5 + 3]) mask[i] = 0
    return { mask, channels }
}
/** Fator dos pontos vistos só com visão no escuro: o navegador dessatura o mapa e aplica esta claridade. */
export const NIGHT_FACTOR = 0.45
/**
 * Máscara de luz da perspectiva, sem nenhum pixel do mapa: RGB é o fator que multiplica o mapa, alfa separa o que é
 * visto (255) do que não é (0). `night` marca os pontos sem luz alcançados só pela visão no escuro.
 * Com `allowed`, só os pontos opacos da máscara confirmada (mesma grade) podem aparecer.
 */
export function maskRaw(view: RasterView, rect: Rect, step = 1, allowed?: Uint8Array, prepared?: Prepared) {
    const size = reduced(rect, step)
    const { mask, channels } = prepared ?? rasterVisibility(view, rect, step)
    const data = Buffer.alloc(size.width * size.height * 4),
        { base, tone } = view
    let any = false,
        night: Buffer | undefined
    for (let index = 0; index < mask.length; index++) {
        const m = mask[index],
            offset = index * 5,
            end = index * 4
        if (!m || (allowed && !allowed[end + 3])) continue
        const weight = channels[offset + 3] + base
        any = true
        if (!weight) {
            data[end] = data[end + 1] = data[end + 2] = Math.round(NIGHT_FACTOR * 255)
            night ??= Buffer.alloc(data.length)
            night[end + 3] = 255
        } else {
            const v = (m === 2 ? 1 : Math.max(0.1, base, channels[offset + 4])) / weight
            for (let k = 0; k < 3; k++) data[end + k] = Math.round(255 * (channels[offset + k] + tone[k] * base) * v)
        }
        data[end + 3] = 255
    }
    return { any, data, night, ...size }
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
