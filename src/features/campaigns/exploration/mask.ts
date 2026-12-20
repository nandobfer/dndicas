export const size = 256
export const emptyMask = () => Buffer.alloc((size * size) / 8)
export type Masks = Map<string, Buffer>
export function mark(bits: Buffer, i: number) {
    bits[i >> 3] |= 1 << (i & 7)
}
export function contains(bits: Buffer, i: number) {
    return !!(bits[i >> 3] & (1 << (i & 7)))
}
export function merge(bits: Buffer, delta: Buffer, remove = false) {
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
