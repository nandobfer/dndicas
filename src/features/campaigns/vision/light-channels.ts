import type { Point } from "../maps/geometry"
import { falloff } from "./perception"

/** Recorte em pixels inteiros do mapa: `[x, y, largura, altura]`. */
export type Rect = [number, number, number, number]
export type Raster = (
    left: number,
    top: number,
    width: number,
    height: number,
    visit: (i: number, r2: number) => void,
    step?: number,
) => void
export type LightSource = { raster: Raster; origin: Point; radius: number; bright: number; power: number; color: number[] }

/** Tamanho da grade reduzida de um recorte. */
export function reduced([, , width, height]: Rect, step: number) {
    return { width: Math.ceil(width / step), height: Math.ceil(height / step) }
}
export const touches = ({ origin, radius }: LightSource, [x, y, width, height]: Rect) =>
    origin.x + radius >= x && origin.y + radius >= y && origin.x - radius < x + width && origin.y - radius < y + height

/**
 * Contribuição das luzes em cada ponto do recorte, usada pelo recorte do jogador e pela luz do mestre:
 * soma das cores ponderadas (3 canais), soma dos pesos e maior potência. Com `mask`, pula os pontos zerados.
 * `reach` recebe a maior queda (`falloff`) de cada ponto, sem a intensidade: diz o quão perto da orla ele está.
 */
export function lightChannels(lights: LightSource[], rect: Rect, step = 1, mask?: Uint8Array, reach?: Float32Array) {
    const [x, y, width, height] = rect,
        size = reduced(rect, step),
        channels = new Float32Array(size.width * size.height * 5)
    for (const l of lights) {
        if (!touches(l, rect)) continue
        l.raster(
            x,
            y,
            width,
            height,
            (i, d) => {
                if (mask && !mask[i]) return
                const near = falloff(Math.sqrt(d), l.bright, l.radius),
                    w = l.power * near,
                    k = i * 5
                if (reach) reach[i] = Math.max(reach[i], near)
                channels[k] += w * l.color[0]
                channels[k + 1] += w * l.color[1]
                channels[k + 2] += w * l.color[2]
                channels[k + 3] += w
                channels[k + 4] = Math.max(channels[k + 4], w)
            },
            step,
        )
    }
    return channels
}
