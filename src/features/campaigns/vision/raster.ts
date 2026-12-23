import { lightChannels, reduced, type LightSource, type Raster, type Rect } from "./light-channels"

export type Prepared = { mask: Uint8Array; channels: Float32Array }
/** O que a máscara de luz lê de uma perspectiva: a da sala, para a exploração, ou a montada no navegador do jogador. */
export type RasterView = {
    base: number
    tone: number[]
    observers: { raster: Raster; dark?: number }[]
    lights: LightSource[]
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
export function maskRaw(view: RasterView, rect: Rect, step = 1, allowed?: ArrayLike<number>, prepared?: Prepared) {
    const size = reduced(rect, step)
    const { mask, channels } = prepared ?? rasterVisibility(view, rect, step)
    const data = new Uint8ClampedArray(size.width * size.height * 4),
        { base, tone } = view
    let any = false,
        night: Uint8ClampedArray<ArrayBuffer> | undefined
    for (let index = 0; index < mask.length; index++) {
        const m = mask[index],
            offset = index * 5,
            end = index * 4
        if (!m || (allowed && !allowed[end + 3])) continue
        const weight = channels[offset + 3] + base
        any = true
        if (!weight) {
            data[end] = data[end + 1] = data[end + 2] = Math.round(NIGHT_FACTOR * 255)
            night ??= new Uint8ClampedArray(data.length)
            night[end + 3] = 255
        } else {
            const v = (m === 2 ? 1 : Math.max(0.1, base, channels[offset + 4])) / weight
            for (let k = 0; k < 3; k++) data[end + k] = Math.round(255 * (channels[offset + k] + tone[k] * base) * v)
        }
        data[end + 3] = 255
    }
    return { any, data, night, ...size }
}
