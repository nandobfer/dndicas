import type { Obstacles, ScaleParams, Trail } from "@/features/vtt-engine/contracts"
import { classicCore } from "@/features/campaigns/engine/classic"

/**
 * Binário de mentira: a mesma interface numérica do `meridiano-wasm`, com as contas do clássico. Serve para testar o adaptador e as falhas
 * sem compilar Rust. O binário de verdade é conferido em `wasm.test.ts`.
 */
export function fakeExports(patch: Record<string, unknown> = {}) {
    const memory = new WebAssembly.Memory({ initial: 2 }),
        buffer = new Float64Array(memory.buffer, 1024, 1024 * 3),
        input = new Float64Array(memory.buffer, 32768, 12288)
    const angle = (cos: number, sin: number) => (Math.atan2(sin, cos) * 180) / Math.PI
    let grid = { x: 0, y: 0, size: 1, rotation: 0 },
        scale: ScaleParams | undefined,
        trail: Trail | undefined,
        walls: Obstacles | undefined
    const emit = (x: number, y: number) => {
        buffer[0] = x
        buffer[1] = y
        return Number(Number.isFinite(x) && Number.isFinite(y))
    }
    const point = ({ x, y }: { x: number; y: number }) => emit(x, y)
    return {
        memory,
        meridiano_abi: () => 1,
        meridiano_version: () => (1 << 16) | (2 << 8) | 3,
        meridiano_capability: (code: number) => Number(code < 4),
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
        ...patch,
    } as unknown as WebAssembly.Exports
}
