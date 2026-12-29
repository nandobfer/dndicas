import type { MovementSpace, Obstacles, ScaleParams, Trail } from "@/features/vtt-engine/contracts"
import { classicCore } from "@/features/campaigns/engine/classic"

/**
 * Binário de mentira: a mesma interface numérica do `meridiano-wasm`, com as contas do clássico. Serve para testar o adaptador e as falhas
 * sem compilar Rust. O binário de verdade é conferido em `wasm.test.ts`.
 */
export function fakeExports(patch: Record<string, unknown> = {}) {
    const memory = new WebAssembly.Memory({ initial: 2 }),
        buffer = new Float64Array(memory.buffer, 1024, 1024 * 3),
        input = new Float64Array(memory.buffer, 32768, 8192),
        moves = new Float64Array(memory.buffer, 98304, 4096)
    /** Volta ao ângulo que gerou este cosseno: `atan2` sozinho erra na última casa. */
    const angle = (cos: number, sin: number) => {
        const raw = (Math.atan2(sin, cos) * 180) / Math.PI,
            tidy = Math.round(raw * 1e6) / 1e6
        return Math.cos((tidy * Math.PI) / 180) === cos && Math.sin((tidy * Math.PI) / 180) === sin ? tidy : raw
    }
    let grid = { x: 0, y: 0, size: 1, rotation: 0 },
        scale: ScaleParams | undefined,
        trail: Trail | undefined,
        walls: Obstacles | undefined,
        space: MovementSpace = classicCore.movement.open(),
        held = 0
    const emit = (x: number, y: number) => {
        buffer[0] = x
        buffer[1] = y
        return Number(Number.isFinite(x) && Number.isFinite(y))
    }
    /** O clássico lança onde o binário responde -1. */
    const answer = (run: () => number) => {
        try {
            return run()
        } catch {
            return -1
        }
    }
    const place = (points: { x: number; y: number }[]) => {
        points.forEach(({ x, y }, i) => moves.set([x, y], i * 2))
        return points.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y)) ? points.length : -1
    }
    const at = (i: number) => ({ x: moves[i], y: moves[i + 1] })
    const point = ({ x, y }: { x: number; y: number }) => emit(x, y)
    return {
        memory,
        meridiano_abi: () => 1,
        meridiano_version: () => (1 << 16) | (2 << 8) | 3,
        meridiano_capability: (code: number) => Number(code < 5),
        meridiano_max_points: () => 1024,
        meridiano_buffer: () => 1024,
        meridiano_grid_set: (x: number, y: number, size: number, cos: number, sin: number) => {
            grid = { x, y, size, rotation: angle(cos, sin) }
            return Number(size > 0)
        },
        meridiano_grid_from_world: (x: number, y: number) => point(classicCore.grid.toGrid(grid, { x, y })),
        meridiano_grid_to_world: (x: number, y: number) => point(classicCore.grid.toWorld(grid, { x, y })),
        meridiano_grid_cell: (x: number, y: number) => point(classicCore.grid.cell(grid, { x, y })),
        meridiano_grid_snap: (x: number, y: number, mode: number, zoom: number) =>
            point(classicCore.grid.snap(grid, { x, y }, mode ? "edges" : "center", zoom)),
        meridiano_measure_set: (x: number, y: number, size: number, cos: number, sin: number, enabled: number, distance: number, diagonal: number) => {
            const kinds = ["simple", "alternating", "euclidean"] as const
            scale = { x, y, size, rotation: angle(cos, sin), enabled: !!enabled, distance, diagonal: kinds[diagonal] }
            trail = classicCore.measurement.trail(scale)
            return Number(size > 0 && distance > 0)
        },
        meridiano_measure_path: (count: number) => {
            const points = Array.from({ length: count }, (_, i) => ({ x: buffer[i * 2], y: buffer[i * 2 + 1] })),
                { segments, total } = classicCore.measurement.path(scale!, points)
            buffer.set([total, ...segments], 2048)
            return 1
        },
        meridiano_trail_clear: () => void (trail = classicCore.measurement.trail(scale!)),
        meridiano_trail_pop: () => (trail!.pop(), 1),
        meridiano_trail_push: (x: number, y: number) => {
            const { segment, total } = trail!.push({ x, y })
            return emit(segment, total)
        },
        meridiano_trail_reach: (x: number, y: number) => {
            const { segment, total } = trail!.reach({ x, y })
            return emit(segment, total)
        },
        meridiano_collision_buffer: (length: number) => (length <= input.length ? 32768 : 0),
        meridiano_collision_load: (count: number) => {
            walls = classicCore.collision.prepare(
                Array.from({ length: count }, (_, i) => ({ a: { x: input[i * 4], y: input[i * 4 + 1] }, b: { x: input[i * 4 + 2], y: input[i * 4 + 3] } })),
            )
            return 1
        },
        meridiano_collision_clear: () => void (walls = undefined),
        meridiano_collision_prefix: (bodies: number, steps: number, cell: number, x: number, y: number) => {
            if (!walls) return -1
            const tokens = Array.from({ length: bodies }, (_, i) => {
                const [px, py, width, height, cos, sin, circle] = input.subarray(i * 7, i * 7 + 7)
                return { position: { x: px, y: py }, size: { width, height }, rotation: -angle(cos, sin), circle: !!circle }
            })
            const path = Array.from({ length: steps }, (_, i) => ({ x: input[bodies * 7 + i * 2], y: input[bodies * 7 + i * 2 + 1] }))
            return walls.prefix(tokens, path, cell, { x, y })
        },
        meridiano_collision_crosses: (ax: number, ay: number, bx: number, by: number) =>
            walls ? Number(walls.crosses({ x: ax, y: ay }, { x: bx, y: by })) : -1,
        meridiano_map_plan: (width: number, height: number, x: number, y: number, zoom: number, viewWidth: number, viewHeight: number, density: number, previous: number) => {
            const { level, visible, regions } = classicCore.map.plan({ width, height, x, y, zoom, viewWidth, viewHeight, density }, previous < 0 ? null : previous)
            buffer.set([level, visible, regions.length, ...regions.flatMap((r) => [r.col, r.row, r.x, r.y, r.width, r.height])])
            return 1
        },
        meridiano_movement_buffer: (length: number) => (length <= moves.length ? 98304 : 0),
        meridiano_movement_apply: (revision: number, lot: number, replace: number, upserts: number, removed: number) =>
            answer(() =>
                Number(
                    space.apply({
                        revision,
                        lot,
                        replace: !!replace,
                        upserts: Array.from({ length: upserts }, (_, i) => {
                            const [key, group, x, y, width, height] = moves.subarray(i * 6, i * 6 + 6)
                            return { key, group, position: { x, y }, size: { width, height } }
                        }),
                        removed: Array.from(moves.subarray(upserts * 6, upserts * 6 + removed)),
                    }),
                ),
            ),
        meridiano_movement_grab: (count: number, pending: number) =>
            answer(() => {
                const origins = Array.from({ length: count + pending }, (_, i) => {
                    const [key, x, y, width, height] = moves.subarray(i * 5, i * 5 + 5)
                    return { key, position: { x, y }, size: { width, height } }
                })
                const keys = space.grab(origins.slice(0, count), origins.slice(count))
                moves.set(keys)
                return (held = keys.length)
            }),
        meridiano_movement_carry: (x: number, y: number) => (held ? place(space.carry({ x, y })) : 0),
        meridiano_movement_land: (x: number, y: number, size: number, cos: number, sin: number, px: number, py: number) =>
            answer(() => place([space.land({ x, y, size, rotation: angle(cos, sin) }, { x: px, y: py })])),
        meridiano_movement_follow: (track: number, when: number, count: number) => {
            space.follow(track, when, Array.from({ length: count }, (_, i) => ({ from: at(i * 4), to: at(i * 4 + 2) })))
            return 1
        },
        meridiano_movement_unfollow: (track: number) => space.unfollow(track),
        meridiano_movement_sample: (now: number, span: number) => place(space.sample(now, span)),
        meridiano_movement_clear: () => {
            space = classicCore.movement.open()
            held = 0
        },
        ...patch,
    } as unknown as WebAssembly.Exports
}
