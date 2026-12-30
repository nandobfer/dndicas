import { DARK, HIDDEN, SEEN, type SightTile } from "@/features/vtt-engine/contracts"
import { lightChannels, reduced, type LightSource, type Raster, type Rect } from "./light-channels"

/** O que a máscara de luz lê de uma perspectiva: a da sala, para a exploração, ou a montada no navegador do jogador. */
export type RasterView = {
    base: number
    tone: number[]
    observers: { raster: Raster; dark?: number }[]
    lights: LightSource[]
}
/** O que cada ponto do recorte é para os observadores: oculto, visto ou visto também no escuro. */
export function sightRaster(observers: RasterView["observers"], rect: Rect, step = 1) {
    const [x, y, width, height] = rect,
        size = reduced(rect, step),
        mask = new Uint8Array(size.width * size.height)
    for (const o of observers)
        o.raster(
            x,
            y,
            width,
            height,
            (i, d) => {
                if (o.dark && d <= o.dark * o.dark) mask[i] = DARK
                else if (!mask[i]) mask[i] = SEEN
            },
            step,
        )
    return mask
}
/** No escuro, a visão comum só alcança o que tem luz. A regra é uma só para o desenho e a exploração, com a máscara de qualquer motor. */
export function dim(mask: Uint8Array, channels: Float32Array, base: number) {
    if (!base) for (let i = 0; i < mask.length; i++) if (mask[i] === SEEN && !channels[i * 5 + 3]) mask[i] = HIDDEN
}
export function rasterVisibility(view: RasterView, rect: Rect, step = 1) {
    const mask = sightRaster(view.observers, rect, step),
        channels = lightChannels(view.lights, rect, step, mask)
    dim(mask, channels, view.base)
    return { mask, channels }
}
/** Fator dos pontos vistos só com visão no escuro: o navegador dessatura o mapa e aplica esta claridade. */
export const NIGHT_FACTOR = 0.45
/**
 * Máscara de luz da perspectiva, sem nenhum pixel do mapa: RGB é o fator que multiplica o mapa, alfa separa o que é
 * visto (255) do que não é (0). `night` marca os pontos sem luz alcançados só pela visão no escuro.
 */
export function maskRaw(view: RasterView, rect: Rect, step = 1) {
    const { mask, channels } = rasterVisibility(view, rect, step)
    return composeMask({ mask, channels, ...reduced(rect, step) }, view)
}
/** Junta a visão e a luz de qualquer motor ao ambiente da cena. Altera `mask`. */
export function composeMask({ mask, channels, width, height }: Pick<SightTile, "mask" | "channels" | "width" | "height">, { base, tone }: Pick<RasterView, "base" | "tone">) {
    dim(mask, channels, base)
    const data = new Uint8ClampedArray(width * height * 4)
    let night: Uint8ClampedArray<ArrayBuffer> | undefined
    for (let index = 0; index < mask.length; index++) {
        const m = mask[index],
            offset = index * 5,
            end = index * 4
        if (!m) continue
        const weight = channels[offset + 3] + base
        if (!weight) {
            data[end] = data[end + 1] = data[end + 2] = Math.round(NIGHT_FACTOR * 255)
            night ??= new Uint8ClampedArray(data.length)
            night[end + 3] = 255
        } else {
            const v = (m === DARK ? 1 : Math.max(0.1, base, channels[offset + 4])) / weight
            for (let k = 0; k < 3; k++) data[end + k] = Math.round(255 * (channels[offset + k] + tone[k] * base) * v)
        }
        data[end + 3] = 255
    }
    return { data, night, width, height }
}
