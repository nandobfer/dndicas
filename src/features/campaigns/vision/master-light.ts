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

/** Quanto do piso entra num ponto: nada enquanto a queda da luz passa de `limit`, tudo perto da orla e fora dela. */
const fade = (reach: number, limit: number) => Math.min(1, Math.max(0, (limit - reach) / (limit * 0.25)))

/**
 * Fatores RGBA (0 a 255) que multiplicam um recorte do mapa do mestre. Usa a mesma mistura do jogador (`cropRaw`):
 * cor média ponderada × maior potência, sem clarear luzes fracas. O piso vale fora das luzes e entra só na orla,
 * onde a queda da luz fica abaixo dele: sem isso, cada luz teria um anel mais escuro que o mapa em volta.
 */
export function masterTile(lights: LightSource[], ambient: Ambient, rect: Rect, step = 1) {
    const size = reduced(rect, step),
        reach = new Float32Array(size.width * size.height),
        channels = lightChannels(lights, rect, step, undefined, reach),
        data = new Uint8ClampedArray(size.width * size.height * 4)
    const base = ambientBase(ambient),
        [red, green, blue] = rgb(ambient.color),
        level = floorLevel(ambient),
        // Parte do piso que a cor ambiente não alcança (por exemplo, o azul sob luz ambiente vermelha).
        tint = [red, green, blue].map((channel) => Math.max(0, ownerFloor - level * channel))
    for (let i = 0, k = 0, p = 0; i < data.length; i += 4, k += 5, p++) {
        const weight = channels[k + 3] + base,
            peak = Math.max(base, channels[k + 4]),
            v = weight ? peak / weight : 0,
            lift = Math.max(0, level - peak) * fade(reach[p], level),
            rest = fade(reach[p], ownerFloor)
        data[i] = 255 * ((channels[k] + red * base) * v + red * lift + tint[0] * rest)
        data[i + 1] = 255 * ((channels[k + 1] + green * base) * v + green * lift + tint[1] * rest)
        data[i + 2] = 255 * ((channels[k + 2] + blue * base) * v + blue * lift + tint[2] * rest)
        data[i + 3] = 255
    }
    return { data, ...size }
}

export const cssColor = (channels: number[]) => `rgb(${channels.map((c) => Math.round(c * 255)).join(",")})`
