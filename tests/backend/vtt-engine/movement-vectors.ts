import { expect } from "vitest"
import type { EngineCore, Mover } from "@/features/vtt-engine/contracts"
import data from "../../fixtures/vtt-engine/movement.json"

type Pair = [number, number]
export const movements = data as unknown as {
    scene: [number, number, number, number, number, number][]
    carries: { leaders: number[]; delta: Pair; held: [number, number, number][] }[]
    lands: { grid: { x: number; y: number; size: number; rotation: number }; size: Pair; point: Pair; end: Pair }[]
    glides: [number, number, number, number][]
    samples: { elapsed: number; span: number; points: Pair[] }[]
}
export const mover = ([key, group, x, y, width, height]: (typeof movements.scene)[number]): Mover => ({ key, group, position: { x, y }, size: { width, height } })

/** Confere uma implementação contra a referência congelada, sem folga: a posição gravada é esta. */
export function checkMovement(core: EngineCore) {
    const space = core.movement.open(),
        upserts = movements.scene.map(mover)
    let sequence = 0
    space.apply({ sequence: ++sequence, replace: true, upserts, removed: [] })
    for (const { leaders, delta, held } of movements.carries) {
        const keys = space.grab(leaders.map((key) => ({ key, position: upserts.find((m) => m.key === key)!.position }))),
            points = space.carry({ x: delta[0], y: delta[1] })
        expect(keys.map((key, i) => [key, points[i].x, points[i].y]), `${leaders} em ${delta}`).toEqual(held)
    }
    for (const { grid, size, point, end } of movements.lands) {
        space.apply({ sequence: ++sequence, replace: true, upserts: [mover([1, 0, 0, 0, ...size])], removed: [] })
        space.grab([{ key: 1, position: { x: 0, y: 0 } }])
        const p = space.land(grid, { x: point[0], y: point[1] })
        // Zero negativo e positivo são o mesmo lugar.
        expect([p.x + 0, p.y + 0], JSON.stringify({ grid, size, point })).toEqual(end.map((n) => n + 0))
    }
    space.follow(1, 1000, movements.glides.map(([ax, ay, bx, by]) => ({ from: { x: ax, y: ay }, to: { x: bx, y: by } })))
    for (const { elapsed, span, points } of movements.samples) {
        // O instante entra como relógio: a subtração reproduz o tempo decorrido.
        const now = 1000 + elapsed
        if (now - 1000 !== elapsed) continue
        expect(space.sample(now, span).map((p) => [p.x, p.y]), `${elapsed} ms`).toEqual(points)
    }
    space.clear()
}
