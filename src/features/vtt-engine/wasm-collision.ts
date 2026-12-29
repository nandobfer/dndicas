import { sent } from "./bridge"
import { EngineFailure, type Body, type CollisionEngine, type Obstacles, type Point } from "./contracts"

export const collisionExports = [
    "meridiano_collision_buffer",
    "meridiano_collision_load",
    "meridiano_collision_clear",
    "meridiano_collision_prefix",
    "meridiano_collision_crosses",
] as const
type Name = (typeof collisionExports)[number]
/** Números por parede e por token na entrada, como em `engine/crates/meridiano-wasm/src/collision.rs`. */
const SEGMENT = 4
const BODY = 7

/** Espaço de escrita no binário com pelo menos `length` números. `reserve` devolve o endereço, que muda quando o espaço cresce. */
export function wasmInput(memory: WebAssembly.Memory, reserve: (length: number) => number) {
    let input = new Float64Array(0)
    return (length: number) => {
        // A vista esvazia quando a memória do núcleo cresce.
        if (input.length >= length && input.length) return input
        const size = Math.max(length, 1),
            address = reserve(size) >>> 0
        if (!address || address % 8 || address + size * 8 > memory.buffer.byteLength) throw new EngineFailure("result")
        return (input = new Float64Array(memory.buffer, address, size))
    }
}

/**
 * Colisão no binário. As paredes são escritas uma vez e ficam indexadas lá dentro; cada consulta leva só os tokens e os deslocamentos.
 * O núcleo guarda um conjunto de paredes por vez: se outro tomou o lugar, este é escrito de novo na próxima consulta.
 */
export function createWasmCollision(call: (name: Name, ...values: number[]) => number, memory: WebAssembly.Memory): CollisionEngine {
    let resident: Obstacles | undefined
    const room = wasmInput(memory, (length) => call("meridiano_collision_buffer", length))
    const write = (bodies: readonly Body[], path: readonly Point[]) => {
        const view = room(bodies.length * BODY + path.length * 2)
        let at = 0
        for (const { position, size, rotation, circle } of bodies) {
            // A mesma conta da referência, que gira pelo ângulo contrário: assim o último bit também é igual.
            const turn = (-rotation * Math.PI) / 180
            view[at++] = position.x
            view[at++] = position.y
            view[at++] = size.width
            view[at++] = size.height
            view[at++] = Math.cos(turn)
            view[at++] = Math.sin(turn)
            view[at++] = Number(circle)
        }
        for (const p of path) {
            view[at++] = p.x
            view[at++] = p.y
        }
        sent(at * 8)
    }
    return {
        prepare(segments) {
            const obstacles: Obstacles = {
                settle() {
                    if (resident === obstacles) return false
                    resident = undefined
                    const view = room(segments.length * SEGMENT)
                    segments.forEach(({ a, b }, i) => {
                        view[i * SEGMENT] = a.x
                        view[i * SEGMENT + 1] = a.y
                        view[i * SEGMENT + 2] = b.x
                        view[i * SEGMENT + 3] = b.y
                    })
                    sent(segments.length * SEGMENT * 8)
                    if (call("meridiano_collision_load", segments.length) !== 1) throw new EngineFailure("result")
                    resident = obstacles
                    return true
                },
                prefix(bodies, path, cell, start) {
                    obstacles.settle()
                    write(bodies, path)
                    const passed = call("meridiano_collision_prefix", bodies.length, path.length, cell, start.x, start.y)
                    if (!Number.isInteger(passed) || passed < 0 || passed > path.length) throw new EngineFailure("result")
                    return passed
                },
                crosses(a, b) {
                    obstacles.settle()
                    const answer = call("meridiano_collision_crosses", a.x, a.y, b.x, b.y)
                    if (answer !== 0 && answer !== 1) throw new EngineFailure("result")
                    return answer === 1
                },
                release() {
                    if (resident !== obstacles) return
                    resident = undefined
                    call("meridiano_collision_clear")
                },
            }
            return obstacles
        },
    }
}
