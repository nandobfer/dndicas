import type { Ambient } from "./schema"
import { lightChannels, reduced, type LightSource, type Rect } from "./light-channels"
import { ambientBase, ownerFloor, rgb } from "./perception"

/** Claridade do mapa do mestre fora das luzes, antes da cor ambiente. */
function floorLevel({ level, intensity }: Ambient) {
    const share = level === "dark" ? 0 : intensity * (level === "dim" ? 0.5 : 1)
    return ownerFloor + (1 - ownerFloor) * share
}
/** Fator RGB (0 a 1) que multiplica o mapa do mestre fora das luzes. Nunca fica abaixo de `ownerFloor`. */
export function masterFloor(ambient: Ambient) {
    const level = floorLevel(ambient)
    return rgb(ambient.color).map((channel) => Math.max(ownerFloor, level * channel))
}

/**
 * Fatores RGBA (0 a 255) que multiplicam um recorte do mapa do mestre. Usa a mesma mistura do jogador (`cropRaw`):
 * cor média ponderada × maior potência. Onde a luz é mais fraca que o piso, o que falta vem do piso, na proporção
 * que resta: a partir dele o valor é o do jogador, e na borda a luz se dissolve no mapa sem formar anel escuro.
 */
export function masterTile(lights: LightSource[], ambient: Ambient, rect: Rect, step = 1) {
    const channels = lightChannels(lights, rect, step),
        size = reduced(rect, step),
        data = new Uint8ClampedArray(size.width * size.height * 4)
    const base = ambientBase(ambient),
        [red, green, blue] = rgb(ambient.color),
        level = floorLevel(ambient),
        // Parte do piso que a cor ambiente não alcança (por exemplo, o azul sob luz ambiente vermelha).
        tint = [red, green, blue].map((channel) => Math.max(0, ownerFloor - level * channel))
    for (let i = 0, k = 0; i < data.length; i += 4, k += 5) {
        const weight = channels[k + 3] + base,
            power = channels[k + 4],
            peak = Math.max(base, power),
            v = weight ? peak / weight : 0,
            lift = Math.max(0, level - peak),
            rest = Math.max(0, 1 - power / level)
        data[i] = 255 * ((channels[k] + red * base) * v + red * lift + tint[0] * rest)
        data[i + 1] = 255 * ((channels[k + 1] + green * base) * v + green * lift + tint[1] * rest)
        data[i + 2] = 255 * ((channels[k + 2] + blue * base) * v + blue * lift + tint[2] * rest)
        data[i + 3] = 255
    }
    return { data, ...size }
}

export const cssColor = (channels: number[]) => `rgb(${channels.map((c) => Math.round(c * 255)).join(",")})`
