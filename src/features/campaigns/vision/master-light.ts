import type { LightTone } from "@/features/vtt-engine/contracts"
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

/** O ambiente da cena como a conta da luz o recebe. */
export const masterTone = (ambient: Ambient): LightTone => ({ base: ambientBase(ambient), level: floorLevel(ambient), floor: ownerFloor, color: rgb(ambient.color) })

/** Faixa junto ao limite do raio, em fração dele, onde o piso volta mesmo sem penumbra. */
const rim = 0.1
/** Quanto uma luz afasta o piso de um ponto: tudo enquanto a queda passa de `limit`, nada na orla. */
const hold = (near: number, edge: number, limit: number) => Math.min(edge, 1, Math.max(0, near / (limit * 0.25) - 3))

/**
 * Fatores RGBA (0 a 255) que multiplicam um recorte do mapa do mestre. Usa a mesma mistura do jogador (`maskRaw`):
 * cor média ponderada × maior potência, sem clarear luzes fracas. O piso vale fora das luzes e entra só na orla,
 * onde a queda da luz fica abaixo dele ou o raio termina: sem isso, haveria um anel mais escuro que o mapa em volta.
 */
export const masterTile = (lights: LightSource[], ambient: Ambient, rect: Rect, step = 1) => paintMaster(lights, masterTone(ambient), rect, step)
export function paintMaster(lights: LightSource[], { base, level, floor, color: tone }: LightTone, rect: Rect, step: number) {
    const size = reduced(rect, step),
        data = new Uint8ClampedArray(size.width * size.height * 4)
    // Parte do piso que a cor ambiente não alcança (por exemplo, o azul sob luz ambiente vermelha).
    const tint = tone.map((channel) => Math.max(0, floor - level * channel)),
        // Vale a luz que mais afasta o piso em cada ponto: combinar luzes diferentes deixaria um corte onde elas se cruzam.
        held = new Float32Array(size.width * size.height * 2)
    const channels = lightChannels(lights, rect, step, undefined, (i, near, left, { radius }) => {
        const edge = left / Math.max(1, radius * rim)
        held[i * 2] = Math.max(held[i * 2], hold(near, edge, level))
        held[i * 2 + 1] = Math.max(held[i * 2 + 1], hold(near, edge, floor))
    })
    for (let i = 0, k = 0, p = 0; i < data.length; i += 4, k += 5, p += 2) {
        const weight = channels[k + 3] + base,
            peak = Math.max(base, channels[k + 4]),
            v = weight ? peak / weight : 0,
            lift = Math.max(0, level - peak) * (1 - held[p]),
            rest = 1 - held[p + 1]
        for (let c = 0; c < 3; c++) {
            const value = (channels[k + c] + tone[c] * base) * v + tone[c] * lift
            data[i + c] = 255 * (value + Math.min(tint[c], Math.max(0, floor - value)) * rest)
        }
        data[i + 3] = 255
    }
    return { data, ...size }
}

export const cssColor = (channels: number[]) => `rgb(${channels.map((c) => Math.round(c * 255)).join(",")})`
