import { received, sent } from "./bridge"
import { EngineFailure, FOG_BYTES, FOG_SIDE, type FogEngine } from "./contracts"
import { located } from "./wasm-light"

export const fogExports = [
    "meridiano_fog_buffer",
    "meridiano_fog_discover",
    "meridiano_fog_merge",
    "meridiano_fog_alpha",
    "meridiano_fog_darken",
    "meridiano_fog_shape",
    "meridiano_fog_clear",
] as const
type Name = (typeof fogExports)[number]
/** Bytes por vértice, como em `engine/crates/meridiano-wasm/src/fog.rs`. */
const VERTEX = 16

/** Névoa no binário. Entrada e saída dividem um espaço de trabalho; toda resposta sai copiada dele. */
export function createWasmFog(call: (name: Name, ...values: number[]) => number, memory: WebAssembly.Memory): FogEngine {
    /** O endereço é pedido a cada operação: a memória pode ter crescido por outra capacidade. */
    const room = (length: number) => {
        const address = located(memory, call("meridiano_fog_buffer", length), length, 1)
        return new Uint8Array(memory.buffer, address, length)
    }
    const copy = (view: Uint8Array, from: number, to: number) => {
        received(to - from)
        return view.slice(from, to)
    }
    const ask = (name: Name, ...values: number[]) => {
        if (call(name, ...values) !== 1) throw new EngineFailure("result")
    }
    const fits = (right: boolean) => {
        if (!right) throw new EngineFailure("result")
    }
    return {
        discover(seen, width, height) {
            fits(seen.length === width * height)
            const view = room(FOG_BYTES + seen.length)
            view.set(seen, FOG_BYTES)
            sent(seen.length)
            ask("meridiano_fog_discover", width, height)
            return copy(view, 0, FOG_BYTES)
        },
        merge(tile, delta, remove) {
            fits(tile.length === FOG_BYTES && delta.length === FOG_BYTES)
            const view = room(FOG_BYTES * 2)
            view.set(tile)
            view.set(delta, FOG_BYTES)
            sent(FOG_BYTES * 2)
            const answer = call("meridiano_fog_merge", Number(remove))
            fits(answer === 1 || answer === 2)
            return { tile: copy(view, 0, FOG_BYTES), changed: answer === 2 }
        },
        shape({ points, radius }, width, height) {
            const columns = Math.ceil(width / FOG_SIDE),
                bytes = columns * FOG_BYTES,
                view = room(bytes + points.length * VERTEX),
                input = new DataView(view.buffer, view.byteOffset + bytes),
                rows = points.map((p) => p.y),
                tiles = new Map<string, Uint8Array>()
            // As faixas são refeitas no mesmo lugar, e os vértices, depois delas, continuam lá.
            points.forEach(({ x, y }, i) => {
                input.setFloat64(i * VERTEX, x, true)
                input.setFloat64(i * VERTEX + 8, y, true)
            })
            sent(points.length * VERTEX)
            const first = Math.max(0, Math.floor((Math.min(...rows) - radius) / FOG_SIDE) * FOG_SIDE),
                last = Math.min(height, Math.max(...rows) + radius + 1)
            for (let top = first; top < last; top += FOG_SIDE) {
                ask("meridiano_fog_shape", points.length, radius, width, height, top)
                for (let column = 0; column < columns; column++) {
                    const tile = view.subarray(column * FOG_BYTES, (column + 1) * FOG_BYTES)
                    if (tile.some(Boolean)) tiles.set(`${column * FOG_SIDE}:${top}`, copy(tile, 0, FOG_BYTES))
                }
            }
            return tiles
        },
        alpha(tile, width, height) {
            fits(tile.length === FOG_BYTES)
            const view = room(FOG_BYTES + width * height * 4)
            view.set(tile)
            sent(FOG_BYTES)
            ask("meridiano_fog_alpha", width, height)
            return new Uint8ClampedArray(copy(view, FOG_BYTES, view.length).buffer)
        },
        darken(pixels, mask) {
            const { length } = pixels
            fits(length === mask.length && length % 4 === 0)
            const view = room(length * 2)
            view.set(pixels)
            view.set(mask, length)
            sent(length * 2)
            ask("meridiano_fog_darken", length / 4)
            const out = new Uint8ClampedArray(copy(view, 0, length).buffer)
            // Um ponto opaco fora da máscara mostraria terreno que ninguém autorizou.
            for (let i = 3; i < length; i += 4) if (out[i] !== (mask[i] > 127 ? 255 : 0)) throw new EngineFailure("result")
            return out
        },
        release: () => void call("meridiano_fog_clear"),
    }
}

/** Três pontos, por todas as operações: descobrir, somar, tirar, pintar, mostrar e escurecer. */
export function verifyFog(fog: FogEngine) {
    const found = fog.discover(Uint8Array.of(1, 0, 2, 0, 0, 1), 3, 2),
        again = fog.merge(found, found, false),
        gone = fog.merge(found, found, true),
        square = [
            { x: 1, y: 1 },
            { x: 1, y: 2 },
            { x: 3, y: 2 },
            { x: 3, y: 1 },
        ],
        painted = fog.shape({ points: square, radius: 0 }, 300, 300),
        dot = fog.shape({ points: [{ x: 1.5, y: 1.5 }], radius: 1 }, 300, 300).get("0:0"),
        alpha = fog.alpha(found, 3, 2),
        dark = fog.darken(Uint8ClampedArray.of(255, 255, 255, 255, 9, 9, 9, 255), Uint8ClampedArray.of(0, 0, 0, 255, 0, 0, 0, 0))
    fog.release()
    return (
        found[0] === 5 && found[32] === 4 && !again.changed && gone.changed && !gone.tile.some(Boolean) &&
        painted.size === 1 && painted.get("0:0")?.[32] === 6 && !!dot && (dot[32] & 2) === 2 &&
        [3, 7, 11, 15, 19, 23].map((i) => alpha[i] / 255).join("") === "101001" && dark.join() === "93,97,107,255,0,0,0,0"
    )
}
