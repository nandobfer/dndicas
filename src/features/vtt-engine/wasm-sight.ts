import { received } from "./bridge"
import { DARK, EngineFailure, type Lamp, type SightEngine, type SightField, type Watcher } from "./contracts"
import { wasmInput } from "./wasm-collision"
import { CHANNELS, located, pointsOf, sameList, writeLamps, writeWalls } from "./wasm-light"

export const sightExports = [
    "meridiano_sight_buffer",
    "meridiano_sight_walls",
    "meridiano_sight_place",
    "meridiano_sight_area",
    "meridiano_sight_mask",
    "meridiano_sight_reached",
    "meridiano_sight_clear",
] as const
type Name = (typeof sightExports)[number]
const colorless = [0, 0, 0]
/** Um observador ocupa o lugar de uma fonte: o alcance no escuro entra na luz plena, e o resto não é lido. */
const asLamp = ({ dark, ...own }: Watcher): Lamp => ({ ...own, bright: dark, power: 0, color: colorless })

/**
 * Visão no binário, com geometria e fontes à parte das do mestre. Ele guarda uma perspectiva por vez: se outra tomou o lugar, esta é
 * escrita de novo no próximo recorte, e nenhum observador de uma é lido com as paredes da outra.
 */
export function createWasmSight(call: (name: Name, ...values: number[]) => number, memory: WebAssembly.Memory): SightEngine {
    const room = wasmInput(memory, (length) => call("meridiano_sight_buffer", length))
    let resident: SightField | undefined,
        placed: { eyes?: readonly Watcher[]; lamps?: readonly Lamp[] } = {}
    const ask = (name: Name, ...values: number[]) => {
        if (call(name, ...values) !== 1) throw new EngineFailure("result")
    }
    const wipe = () => {
        resident = undefined
        placed = {}
        call("meridiano_sight_clear")
    }
    return {
        prepare(segments) {
            const settle = () => {
                if (resident === own) return
                resident = undefined
                placed = {}
                try {
                    writeWalls(room, segments)
                    ask("meridiano_sight_walls", segments.length)
                } catch (error) {
                    // Sem dono, ninguém mais soltaria os buffers da perspectiva anterior.
                    try {
                        wipe()
                    } catch {
                        // Vale a falha que trouxe até aqui.
                    }
                    throw error
                }
                resident = own
            }
            const place = (watchers: readonly Watcher[], lamps: readonly Lamp[]) => {
                if (!placed.eyes || !sameList(placed.eyes, watchers)) {
                    placed.eyes = undefined
                    writeLamps(room, watchers.map(asLamp))
                    ask("meridiano_sight_place", watchers.length, 1)
                    placed.eyes = watchers.slice()
                }
                if (!placed.lamps || !sameList(placed.lamps, lamps)) {
                    placed.lamps = undefined
                    writeLamps(room, lamps)
                    ask("meridiano_sight_place", lamps.length, 0)
                    placed.lamps = lamps.slice()
                }
            }
            const own: SightField = {
                area(watchers, lamps, rect, step) {
                    settle()
                    place(watchers, lamps)
                    const size = pointsOf(rect, step),
                        points = size.width * size.height,
                        light = located(memory, call("meridiano_sight_area", ...rect, step), points * CHANNELS * 4, 4),
                        seen = located(memory, call("meridiano_sight_mask"), points, 1),
                        channels = new Float32Array(memory.buffer, light, points * CHANNELS).slice(),
                        mask = new Uint8Array(memory.buffer, seen, points).slice()
                    received(points * (CHANNELS * 4 + 1))
                    // Um valor desconhecido abriria um ponto que ninguém autorizou.
                    if (mask.some((value) => value > DARK)) throw new EngineFailure("result")
                    return { mask, channels, ...size, sources: call("meridiano_sight_reached", 0), walls: call("meridiano_sight_reached", 1) }
                },
                release() {
                    if (resident === own) wipe()
                },
            }
            return own
        },
    }
}

/** Um observador e uma tocha com uma parede ao lado: visão no escuro, visão comum iluminada e sombra. */
export function verifySight(sight: SightEngine) {
    const field = sight.prepare([{ a: { x: 5, y: -20 }, b: { x: 5, y: 20 } }]),
        own = { origin: { x: 0.5, y: 0.5 }, radius: 10, direction: 0, angle: 360 },
        { mask, channels } = field.area([{ ...own, dark: 2 }], [{ ...own, bright: 10, power: 1, color: [1, 1, 1] }], [0, 0, 8, 1], 1)
    field.release()
    return mask.join("") === "22211000" && channels[3] === 1 && channels[4 * CHANNELS + 3] > 0 && channels[6 * CHANNELS + 3] === 0
}
