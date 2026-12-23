import type { Dimensions } from "../maps/schema"

/** O mapa desenhado sob a luz: imagem estática ou vídeo, sempre inteiro. */
export type MapSource = HTMLImageElement | HTMLVideoElement
/** Máscara recebida: `light` multiplica o mapa e o alfa dela é o que se vê; `night` marca os pontos sem cor. */
export type LightMask = { light: HTMLImageElement; night?: HTMLImageElement }

/** Cor do que não é visto. */
export const VEIL = "#060811"
/** Lembrança: mapa sem cor, a 31% da claridade, sobre um tom frio. */
const memoryTone = [14, 18, 28]

const decode = async (data: string) => {
    const img = new Image()
    img.src = "data:image/webp;base64," + data
    await img.decode()
    return img
}
/** Aceita `luz` ou `luz.escuro`, como a sala envia. */
export async function decodeMask(data: string): Promise<LightMask> {
    const [light, night] = await Promise.all(data.split(".").map(decode))
    return { light, night }
}
export function context(canvas: HTMLCanvasElement) {
    return canvas.getContext("2d")!
}
export const nativeSize = (source: MapSource): Dimensions =>
    "videoWidth" in source ? { width: source.videoWidth, height: source.videoHeight } : { width: source.naturalWidth, height: source.naturalHeight }

/** Tira a cor onde `night` é opaco e multiplica pela luz: a mesma conta do recorte que o servidor fazia. */
export function shade(ctx: CanvasRenderingContext2D, light: CanvasImageSource, night: CanvasImageSource | undefined, w: number, h: number) {
    if (night) {
        ctx.globalCompositeOperation = "color"
        ctx.drawImage(night, 0, 0, w, h)
    }
    ctx.globalCompositeOperation = "multiply"
    ctx.drawImage(light, 0, 0, w, h)
    ctx.globalCompositeOperation = "source-over"
}
/** Trecho do mapa em pixels do próprio arquivo. */
export function drawRegion(
    ctx: CanvasRenderingContext2D,
    source: MapSource,
    map: Dimensions,
    [x, y, w, h]: readonly [number, number, number, number],
    width = w,
    height = h,
) {
    const size = nativeSize(source),
        kx = (size.width || map.width) / map.width,
        ky = (size.height || map.height) / map.height
    ctx.drawImage(source, x * kx, y * ky, w * kx, h * ky, 0, 0, width, height)
}
/**
 * Recorte iluminado de um retângulo do mapa, transparente onde não há visão. `scratch` é reaproveitado: use o resultado
 * antes da próxima chamada.
 */
export function cut(scratch: HTMLCanvasElement, source: MapSource, map: Dimensions, rect: readonly [number, number, number, number], mask: LightMask) {
    const [, , w, h] = rect
    if (scratch.width !== w) scratch.width = w
    if (scratch.height !== h) scratch.height = h
    const ctx = context(scratch)
    ctx.globalCompositeOperation = "source-over"
    ctx.fillStyle = VEIL
    ctx.fillRect(0, 0, w, h)
    drawRegion(ctx, source, map, rect)
    shade(ctx, mask.light, mask.night, w, h)
    ctx.globalCompositeOperation = "destination-in"
    ctx.drawImage(mask.light, 0, 0, w, h)
    return scratch
}
/** Escurece os pontos lembrados de um bloco e apaga os demais. `pixels` traz o mapa; `mask`, os pontos no alfa. */
export function darken(pixels: Uint8ClampedArray, mask: Uint8ClampedArray) {
    for (let i = 0; i < pixels.length; i += 4) {
        const seen = mask[i + 3] > 127,
            gray = Math.floor((pixels[i] * 0.3 + pixels[i + 1] * 0.59 + pixels[i + 2] * 0.11) * 0.31)
        for (let c = 0; c < 3; c++) pixels[i + c] = seen ? memoryTone[c] + gray : 0
        pixels[i + 3] = seen ? 255 : 0
    }
}
/** Bloco de lembrança a partir da imagem estática do mapa, na resolução da máscara recebida. */
export function remember(source: MapSource, map: Dimensions, x: number, y: number, mask: HTMLImageElement) {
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
    darken(pixels.data, bits.data)
    ctx.putImageData(pixels, 0, 0)
    return canvas
}
