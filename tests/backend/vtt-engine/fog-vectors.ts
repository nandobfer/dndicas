import { expect } from "vitest"
import type { EngineCore } from "@/features/vtt-engine/contracts"
import data from "../../fixtures/vtt-engine/fog.json"

type Runs = number[]
type Vectors = {
    discover: { name: string; width: number; height: number; seen: Runs; tile: Runs }[]
    shape: { name: string; points: [number, number][]; radius: number; width: number; height: number; tiles: [string, Runs][] }[]
    merge: { name: string; tile: Runs; delta: Runs; remove: boolean; changed: boolean; out: Runs }[]
    alpha: { width: number; height: number; tile: Runs; out: Runs }[]
    darken: { pixels: number[]; mask: number[]; out: number[] }
}
export const fogs = data as unknown as Vectors
export function unpacked(runs: Runs) {
    const out: number[] = []
    for (let i = 0; i < runs.length; i += 2) for (let n = 0; n < runs[i + 1]; n++) out.push(runs[i])
    return Uint8Array.from(out)
}
const same = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Array.prototype.every.call(a, (value, i) => value === b[i])

/** Confere uma implementação contra a referência congelada, byte a byte, sem alterar as entradas. */
export function checkFog({ fog }: EngineCore) {
    for (const { name, width, height, seen, tile } of fogs.discover) expect(same(fog.discover(unpacked(seen), width, height), unpacked(tile)), name).toBe(true)
    for (const { name, points, radius, width, height, tiles } of fogs.shape) {
        const out = fog.shape({ points: points.map(([x, y]) => ({ x, y })), radius }, width, height)
        expect([...out.keys()].sort(), name).toEqual(tiles.map(([key]) => key))
        for (const [key, tile] of tiles) expect(same(out.get(key)!, unpacked(tile)), `${name} ${key}`).toBe(true)
    }
    for (const { name, tile, delta, remove, changed, out } of fogs.merge) {
        const [own, other] = [unpacked(tile), unpacked(delta)],
            answer = fog.merge(own, other, remove)
        expect([answer.changed, same(answer.tile, unpacked(out)), same(own, unpacked(tile)), same(other, unpacked(delta))], name).toEqual([changed, true, true, true])
    }
    for (const { width, height, tile, out } of fogs.alpha) {
        const rgba = fog.alpha(unpacked(tile), width, height)
        expect(same(rgba.filter((_, i) => i % 4 === 3), unpacked(out)), `alfa ${width}×${height}`).toBe(true)
        expect(rgba.some((value, i) => i % 4 !== 3 && value !== 0)).toBe(false)
    }
    const pixels = Uint8ClampedArray.from(fogs.darken.pixels)
    expect(same(fog.darken(pixels, Uint8ClampedArray.from(fogs.darken.mask)), fogs.darken.out)).toBe(true)
    expect(same(pixels, fogs.darken.pixels)).toBe(true)
}
