import type { FogEngine } from "@/features/vtt-engine/contracts"
import { rasterOutline } from "../exploration/geometry"
import { contains, darken, emptyMask, mark, merge, size } from "../exploration/mask"

/** As funções da exploração pelo contrato da névoa. São a referência do Rust. */
export const classicFog: FogEngine = {
    discover(seen, width) {
        const tile = emptyMask()
        for (let i = 0; i < seen.length; i++) if (seen[i]) mark(tile, Math.floor(i / width) * size + (i % width))
        return tile
    },
    merge(tile, delta, remove) {
        // Cópia de verdade: `slice` de um Buffer dividiria a memória com a entrada.
        const next = new Uint8Array(tile)
        return { changed: merge(next, delta, remove), tile: next }
    },
    shape: rasterOutline,
    alpha(tile, width, height) {
        const data = new Uint8ClampedArray(width * height * 4)
        for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) if (contains(tile, j * size + i)) data[(j * width + i) * 4 + 3] = 255
        return data
    },
    darken(pixels, mask) {
        const out = new Uint8ClampedArray(pixels)
        darken(out, mask)
        return out
    },
    release() {},
}
