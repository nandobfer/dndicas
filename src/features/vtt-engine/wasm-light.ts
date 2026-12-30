import { received, sent } from "./bridge"
import { EngineFailure, type Lamp, type LightEngine, type LightField, type LightRect, type LightTone, type Segment } from "./contracts"
import { wasmInput } from "./wasm-collision"

export const lightExports = [
    "meridiano_light_buffer",
    "meridiano_light_walls",
    "meridiano_light_lamps",
    "meridiano_light_tone",
    "meridiano_light_master",
    "meridiano_light_channels",
    "meridiano_light_reached",
    "meridiano_light_clear",
] as const
type Name = (typeof lightExports)[number]
/** Números por parede, por fonte e por ponto da mistura, como em `engine/crates/meridiano-wasm/src/light.rs`. */
const SEGMENT = 4
const LAMP = 12
export const CHANNELS = 5

const rad = Math.PI / 180
/** Os mesmos objetos na mesma ordem: nada mudou desde a última escrita. */
export const sameList = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((item, i) => item === b[i])
type Room = (length: number) => Float64Array
export function writeWalls(room: Room, segments: readonly Segment[]) {
    const view = room(segments.length * SEGMENT)
    segments.forEach(({ a, b }, i) => {
        view[i * SEGMENT] = a.x
        view[i * SEGMENT + 1] = a.y
        view[i * SEGMENT + 2] = b.x
        view[i * SEGMENT + 3] = b.y
    })
    sent(segments.length * SEGMENT * 8)
}
export function writeLamps(room: Room, lamps: readonly Lamp[]) {
    const view = room(lamps.length * LAMP)
    let at = 0
    for (const { origin, radius, bright, power, color, direction, angle } of lamps) {
        // O seno e o cosseno são os do JavaScript, na mesma conta da referência.
        const start = direction * rad
        for (const value of [origin.x, origin.y, radius, bright, power, color[0], color[1], color[2], Math.cos(start), Math.sin(start), Math.cos((angle * rad) / 2), Number(angle >= 360)])
            view[at++] = value
    }
    sent(at * 8)
}
/** Pontos de um recorte reduzido. */
export const pointsOf = ([, , width, height]: LightRect, step: number) => ({ width: Math.ceil(width / step), height: Math.ceil(height / step) })
/** Endereço devolvido pelo núcleo, conferido contra a memória atual, que pode ter crescido na conta. */
export function located(memory: WebAssembly.Memory, value: number, length: number, unit: number) {
    const address = value >>> 0
    if (!address || address % unit || address + length > memory.buffer.byteLength) throw new EngineFailure("result")
    return address
}

/**
 * Luz no binário. As paredes entram quando mudam e as fontes quando alguma muda; cada recorte volta inteiro, copiado para fora da memória
 * do núcleo. Ele guarda um conjunto de paredes por vez: se outro tomou o lugar, este é escrito de novo no próximo recorte.
 */
export function createWasmLight(call: (name: Name, ...values: number[]) => number, memory: WebAssembly.Memory): LightEngine {
    const room = wasmInput(memory, (length) => call("meridiano_light_buffer", length))
    let resident: LightField | undefined,
        placed: readonly Lamp[] | undefined,
        toned: LightTone | undefined
    const ask = (name: Name, ...values: number[]) => {
        if (call(name, ...values) !== 1) throw new EngineFailure("result")
    }
    const place = (lamps: readonly Lamp[]) => {
        if (placed && sameList(placed, lamps)) return
        placed = undefined
        writeLamps(room, lamps)
        ask("meridiano_light_lamps", lamps.length)
        placed = lamps.slice()
    }
    const paint = (tone: LightTone) => {
        if (toned === tone) return
        toned = undefined
        const { base, level, floor, color } = tone
        ask("meridiano_light_tone", base, level, floor, color[0], color[1], color[2])
        toned = tone
    }
    /** Calcula o recorte e devolve onde ele está. */
    const area = (name: Name, rect: LightRect, step: number, unit: number, values: number) => {
        const size = pointsOf(rect, step),
            length = size.width * size.height * values * unit
        return { size, address: located(memory, call(name, ...rect, step), length, unit), length }
    }
    const wipe = () => {
        resident = placed = toned = undefined
        try {
            call("meridiano_light_clear")
        } catch {
            // Vale a falha que trouxe até aqui.
        }
    }
    return {
        prepare(segments) {
            const settle = () => {
                if (resident === own) return
                resident = placed = undefined
                try {
                    writeWalls(room, segments)
                    ask("meridiano_light_walls", segments.length)
                } catch (error) {
                    // Sem dono, ninguém mais soltaria os buffers do mapa anterior.
                    wipe()
                    throw error
                }
                resident = own
            }
            const own: LightField = {
                master(lamps, tone, rect, step) {
                    settle()
                    place(lamps)
                    paint(tone)
                    const { size, address, length } = area("meridiano_light_master", rect, step, 1, 4),
                        data = new Uint8ClampedArray(memory.buffer, address, length).slice()
                    received(length)
                    // O recorte é sempre opaco: um ponto que não foi escrito apagaria o mapa.
                    for (let i = 3; i < length; i += 4) if (data[i] !== 255) throw new EngineFailure("result")
                    return { data, ...size, lamps: call("meridiano_light_reached", 0), walls: call("meridiano_light_reached", 1) }
                },
                channels(lamps, rect, step) {
                    settle()
                    place(lamps)
                    const { address, length } = area("meridiano_light_channels", rect, step, 4, CHANNELS)
                    received(length)
                    return new Float32Array(memory.buffer, address, length / 4).slice()
                },
                release() {
                    if (resident !== own) return
                    resident = placed = toned = undefined
                    call("meridiano_light_clear")
                },
            }
            return own
        },
    }
}

/** Uma tocha com uma parede ao lado: o centro, um ponto livre e um na sombra. */
export function verifyLight(light: LightEngine) {
    const field = light.prepare([{ a: { x: 4, y: -20 }, b: { x: 4, y: 20 } }]),
        lamp = { origin: { x: 0.5, y: 0.5 }, radius: 10, bright: 10, power: 1, color: [1, 1, 1], direction: 0, angle: 360 }
    const { data } = field.master([lamp], { base: 0, level: 0.42, floor: 0.42, color: [1, 1, 1] }, [0, 0, 8, 1], 1)
    field.release()
    return data[0] === 255 && data[8] === 244 && data[24] === 107
}
