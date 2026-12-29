import { EngineFailure, type Glide, type MovementEngine, type MovementSpace, type Point } from "./contracts"

export const movementExports = [
    "meridiano_movement_buffer",
    "meridiano_movement_apply",
    "meridiano_movement_grab",
    "meridiano_movement_carry",
    "meridiano_movement_land",
    "meridiano_movement_follow",
    "meridiano_movement_unfollow",
    "meridiano_movement_sample",
    "meridiano_movement_clear",
] as const
type Name = (typeof movementExports)[number]
/** Números por item na entrada, como em `engine/crates/meridiano-wasm/src/movement.rs`. */
const MOVER = 6
const LEADER = 3
const GLIDE = 4

/** Movimentação no binário. A cena fica lá dentro: cada chamada leva só o que mudou e devolve só quem andou. */
export function createWasmMovement(call: (name: Name, ...values: number[]) => number, memory: WebAssembly.Memory): MovementEngine {
    let data = new Float64Array(0),
        resident: MovementSpace | undefined
    /** Espaço para `length` números, na entrada ou na saída. A vista esvazia quando a memória do núcleo cresce. */
    const room = (length: number) => {
        if (data.length >= length && data.length) return data
        const size = Math.max(length, 1),
            address = call("meridiano_movement_buffer", size) >>> 0
        if (!address || address % 8 || address + size * 8 > memory.buffer.byteLength) throw new EngineFailure("result")
        return (data = new Float64Array(memory.buffer, address, size))
    }
    const expect = (answer: number, wanted: number) => {
        if (answer !== wanted) throw new EngineFailure("result")
    }
    const points = (count: number): Point[] => {
        const view = room(count * 2)
        return Array.from({ length: count }, (_, i) => {
            const p = { x: view[i * 2], y: view[i * 2 + 1] }
            if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) throw new EngineFailure("result")
            return p
        })
    }
    return {
        open() {
            let held = 0
            const present = new Set<number>(),
                tracks = new Map<number, number>()
            const own = () => {
                if (resident !== space) throw new EngineFailure("result")
            }
            const space: MovementSpace = {
                apply({ sequence, replace, upserts, removed }) {
                    own()
                    const view = room(upserts.length * MOVER + removed.length)
                    let at = 0
                    for (const { key, group, position, size } of upserts)
                        for (const n of [key, group, position.x, position.y, size.width, size.height]) view[at++] = n
                    for (const key of removed) view[at++] = key
                    const answer = call("meridiano_movement_apply", sequence, Number(replace), upserts.length, removed.length)
                    if (answer === 0) return false
                    expect(answer, 1)
                    if (replace) present.clear()
                    for (const key of removed) present.delete(key)
                    for (const { key } of upserts) present.add(key)
                    held = 0
                    return true
                },
                grab(leaders) {
                    own()
                    const view = room(Math.max(leaders.length * LEADER, present.size))
                    leaders.forEach(({ key, position }, i) => {
                        view[i * LEADER] = key
                        view[i * LEADER + 1] = position.x
                        view[i * LEADER + 2] = position.y
                    })
                    held = 0
                    const count = call("meridiano_movement_grab", leaders.length)
                    if (!Number.isInteger(count) || count < leaders.length || count > present.size) throw new EngineFailure("result")
                    held = count
                    return Array.from(room(count).subarray(0, count))
                },
                carry(delta) {
                    own()
                    room(held * 2)
                    expect(call("meridiano_movement_carry", delta.x, delta.y), held)
                    return points(held)
                },
                land(grid, p) {
                    own()
                    room(2)
                    const turn = (grid.rotation * Math.PI) / 180
                    expect(call("meridiano_movement_land", grid.x, grid.y, grid.size, Math.cos(turn), Math.sin(turn), p.x, p.y), 1)
                    return points(1)[0]
                },
                follow(track, at, glides: readonly Glide[]) {
                    own()
                    const view = room(glides.length * GLIDE)
                    glides.forEach(({ from, to }, i) => view.set([from.x, from.y, to.x, to.y], i * GLIDE))
                    expect(call("meridiano_movement_follow", track, at, glides.length), 1)
                    tracks.set(track, glides.length)
                },
                unfollow(track) {
                    own()
                    call("meridiano_movement_unfollow", track)
                    tracks.delete(track)
                },
                sample(now, span) {
                    own()
                    let total = 0
                    for (const count of tracks.values()) total += count
                    room(total * 2)
                    expect(call("meridiano_movement_sample", now, span), total)
                    return points(total)
                },
                clear() {
                    if (resident !== space) return
                    call("meridiano_movement_clear")
                    held = 0
                    present.clear()
                    tracks.clear()
                },
            }
            call("meridiano_movement_clear")
            return (resident = space)
        },
    }
}
