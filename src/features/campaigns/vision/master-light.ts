import type { Ambient, Light } from "./schema"
import { ambientBase, falloff, ownerFloor, rgb } from "./perception"

/** Fator RGB (0 a 1) que multiplica o mapa do mestre fora das luzes. Nunca fica abaixo de `ownerFloor`. */
export function masterFloor(ambient: Ambient) {
    const share = ambient.level === "dark" ? 0 : ambient.intensity * (ambient.level === "dim" ? 0.5 : 1),
        level = ownerFloor + (1 - ownerFloor) * share
    return rgb(ambient.color).map((channel) => Math.max(ownerFloor, level * channel))
}

/**
 * Paradas `[posição, opacidade]` do gradiente da luz sobre o piso, com a queda usada na visão do jogador.
 * `falloff` é linear em cada trecho, então três paradas a reproduzem.
 */
export function lightStops({ bright, dim, intensity }: Light, ambient: Ambient): [number, number][] {
    const radius = bright + dim,
        opacity = (r: number) => (intensity * falloff(r, bright, radius)) / (1 + ambientBase(ambient))
    const stops: [number, number][] = [
        [0, opacity(0)],
        [bright / radius, opacity(bright)],
    ]
    if (dim) stops.push([1, opacity(radius)])
    return stops
}

export const cssColor = (channels: number[], alpha = 1) => `rgba(${channels.map((c) => Math.round(c * 255)).join(",")},${alpha})`
