import { FOG_BYTES, FOG_SIDE } from "@/features/vtt-engine/contracts"

export const size = FOG_SIDE
export const emptyMask = (): Uint8Array => new Uint8Array(FOG_BYTES)
export type Masks = Map<string, Uint8Array>
export function mark(bits: Uint8Array, i: number) {
    bits[i >> 3] |= 1 << (i & 7)
}
export function contains(bits: Uint8Array, i: number) {
    return !!(bits[i >> 3] & (1 << (i & 7)))
}
export function merge(bits: Uint8Array, delta: Uint8Array, remove = false) {
    let changed = false
    for (let i = 0; i < bits.length; i++) {
        const next = remove ? bits[i] & ~delta[i] : bits[i] | delta[i]
        if (next !== bits[i]) {
            bits[i] = next
            changed = true
        }
    }
    return changed
}
/** Lembrança: mapa sem cor, a 31% da claridade, sobre um tom frio. */
const memoryTone = [14, 18, 28]
/** Escurece os pontos lembrados de um bloco e apaga os demais. `pixels` traz o mapa; `mask`, os pontos no alfa. */
export function darken(pixels: Uint8ClampedArray, mask: Uint8ClampedArray) {
    for (let i = 0; i < pixels.length; i += 4) {
        const seen = mask[i + 3] > 127,
            gray = Math.floor((pixels[i] * 0.3 + pixels[i + 1] * 0.59 + pixels[i + 2] * 0.11) * 0.31)
        for (let c = 0; c < 3; c++) pixels[i + c] = seen ? memoryTone[c] + gray : 0
        pixels[i + 3] = seen ? 255 : 0
    }
}
