import type { Dimensions } from "../maps/schema"
import { isProgressive, type MapSource } from "../maps/map-source"
import { darken } from "../exploration/mask"
import type { Rect } from "./light-channels"

/** Cor do que não é visto. */
export const VEIL = "#060811"

export function context(canvas: HTMLCanvasElement) {
    return canvas.getContext("2d")!
}
export const nativeSize = (source: HTMLImageElement | HTMLVideoElement): Dimensions =>
    "videoWidth" in source ? { width: source.videoWidth, height: source.videoHeight } : { width: source.naturalWidth, height: source.naturalHeight }

/** Tira a cor onde `night` é opaco e multiplica pela luz. `from` recorta os Canvas de luz; `to` é o trecho do mapa. */
export function shade(ctx: CanvasRenderingContext2D, light: CanvasImageSource, night: CanvasImageSource | undefined, from: Rect, to: Rect) {
    if (night) {
        ctx.globalCompositeOperation = "color"
        ctx.drawImage(night, ...from, ...to)
    }
    ctx.globalCompositeOperation = "multiply"
    ctx.drawImage(light, ...from, ...to)
    ctx.globalCompositeOperation = "source-over"
}
/** Trecho do mapa em pixels do próprio arquivo, da melhor imagem que houver. */
export function drawRegion(
    ctx: CanvasRenderingContext2D,
    source: MapSource,
    map: Dimensions,
    [x, y, w, h]: readonly [number, number, number, number],
    width = w,
    height = h,
) {
    const image = isProgressive(source) ? source.image : source
    if (!image) return
    const size = nativeSize(image),
        kx = (size.width || map.width) / map.width,
        ky = (size.height || map.height) / map.height
    ctx.drawImage(image, x * kx, y * ky, w * kx, h * ky, 0, 0, width, height)
}
export { darken }
/** Lembrança de um bloco: recebe o mapa e a máscara dele em RGBA, sem alterar nenhum dos dois. */
export type Darken = (pixels: Uint8ClampedArray, mask: Uint8ClampedArray) => Uint8ClampedArray
/** Bloco de lembrança a partir da imagem estática do mapa, na resolução da máscara recebida. Sem `engine`, vale o TypeScript direto. */
export function remember(source: MapSource, map: Dimensions, x: number, y: number, mask: HTMLImageElement, engine?: Darken) {
    const canvas = document.createElement("canvas"),
        w = (canvas.width = mask.naturalWidth),
        h = (canvas.height = mask.naturalHeight),
        ctx = canvas.getContext("2d", { willReadFrequently: true })!
    ctx.drawImage(mask, 0, 0)
    const bits = ctx.getImageData(0, 0, w, h)
    ctx.globalCompositeOperation = "source-over"
    ctx.fillStyle = VEIL
    ctx.fillRect(0, 0, w, h)
    drawRegion(ctx, source, map, [x, y, Math.min(256, map.width - x), Math.min(256, map.height - y)], w, h)
    const pixels = ctx.getImageData(0, 0, w, h)
    if (engine) pixels.data.set(engine(pixels.data, bits.data))
    else darken(pixels.data, bits.data)
    ctx.putImageData(pixels, 0, 0)
    return canvas
}
