import type { Lamp, LightField, LightTone, MovementSpace, Obstacles, ScaleParams, SightField, Trail, Watcher } from "@/features/vtt-engine/contracts"
import { classicCore } from "@/features/campaigns/engine/classic"

/**
 * Binário de mentira: a mesma interface numérica do `meridiano-wasm`, com as contas do clássico. Serve para testar o adaptador e as falhas
 * sem compilar Rust. O binário de verdade é conferido em `wasm.test.ts`.
 */
export function fakeExports(patch: Record<string, unknown> = {}) {
    const memory = new WebAssembly.Memory({ initial: 2 })
    let buffer: Float64Array, input: Float64Array, lights: Float64Array, moves: Float64Array
    const views = () => {
        buffer = new Float64Array(memory.buffer, 1024, 1024 * 3)
        lights = new Float64Array(memory.buffer, 25600, 640)
        input = new Float64Array(memory.buffer, 32768, 8192)
        moves = new Float64Array(memory.buffer, 98304, 4096)
    }
    views()
    /** Recorte da luz: o pequeno cabe na memória inicial; o grande a faz crescer, e as vistas antigas esvaziam. */
    const emitLight = (data: Uint8Array | Uint8ClampedArray) => {
        const at = data.length <= 2048 ? 30720 : 131072,
            missing = at + data.length - memory.buffer.byteLength
        if (missing > 0) {
            memory.grow(Math.ceil(missing / 65536))
            views()
        }
        new Uint8Array(memory.buffer, at, data.length).set(data)
        return at
    }
    /** Mistura e, logo depois dela, um byte por ponto. */
    const emitSight = (channels: Float32Array, mask: Uint8Array) => {
        const bytes = new Uint8Array(channels.byteLength + mask.length)
        bytes.set(new Uint8Array(channels.buffer, channels.byteOffset, channels.byteLength))
        bytes.set(mask, channels.byteLength)
        const at = emitLight(bytes)
        seenAt = at + channels.byteLength
        return at
    }
    /** O binário recebe seno e cosseno; o clássico, graus. Os testes usam ângulos inteiros. */
    const degrees = (value: number) => Math.round(value * 1e6) / 1e6
    let shadows: LightField | undefined,
        lamps: Lamp[] = [],
        tone: LightTone | undefined,
        reached = [0, 0]
    let sight: SightField | undefined,
        eyes: Watcher[] = [],
        torches: Lamp[] = [],
        seenAt = 0,
        beheld = [0, 0]
    /** Volta ao ângulo que gerou este cosseno: `atan2` sozinho erra na última casa. */
    const angle = (cos: number, sin: number) => {
        const raw = (Math.atan2(sin, cos) * 180) / Math.PI,
            tidy = Math.round(raw * 1e6) / 1e6
        return Math.cos((tidy * Math.PI) / 180) === cos && Math.sin((tidy * Math.PI) / 180) === sin ? tidy : raw
    }
    const readLamps = (count: number): Lamp[] =>
        Array.from({ length: count }, (_, i) => {
            const [x, y, radius, bright, power, r, g, b, cos, sin, limit, whole] = lights.subarray(i * 12, i * 12 + 12)
            return { origin: { x, y }, radius, bright, power, color: [r, g, b], direction: degrees(angle(cos, sin)), angle: whole ? 360 : degrees((Math.acos(limit) * 360) / Math.PI) }
        })
    const readWalls = (count: number) =>
        Array.from({ length: count }, (_, i) => ({ a: { x: lights[i * 4], y: lights[i * 4 + 1] }, b: { x: lights[i * 4 + 2], y: lights[i * 4 + 3] } }))
    /** Espaço da névoa: o pequeno, como o da verificação de carga, divide a entrada; o grande fica depois de tudo e faz a memória crescer. */
    const FOG_AT = 589824,
        FOG_SMALL = 32768,
        FOG_ROOM = 1 << 19,
        TILE = 8192
    let fogged = 0,
        fogAt = FOG_SMALL
    const fogRoom = (length: number) => new Uint8Array(memory.buffer, fogAt, length)
    const foggy = (length: number, run: (room: Uint8Array) => number) => (length <= fogged ? run(fogRoom(length)) : 0)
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
        meridiano_capability: (code: number) => Number(code < 9),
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
        meridiano_compose_plan: (count: number) => {
            const view = (at: number) => ({ width: buffer[at], height: buffer[at + 1], x: buffer[at + 2], y: buffer[at + 3], zoom: buffer[at + 4], density: buffer[at + 5] }),
                dirty = Array.from({ length: count }, (_, i) => [...buffer.subarray(12 + i * 4, 16 + i * 4)] as [number, number, number, number]),
                { full, dx, dy, rects } = classicCore.compose.plan(buffer[6] ? view(6) : null, view(0), dirty)
            buffer.set([Number(full), dx, dy, rects.length, ...rects.flat()])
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
        meridiano_light_buffer: (length: number) => (length <= lights.length ? 25600 : 0),
        meridiano_light_walls: (count: number) => {
            shadows = classicCore.light.prepare(readWalls(count))
            return 1
        },
        meridiano_light_lamps: (count: number) => {
            lamps = readLamps(count)
            return 1
        },
        meridiano_light_tone: (base: number, level: number, floor: number, r: number, g: number, b: number) => {
            tone = { base, level, floor, color: [r, g, b] }
            return 1
        },
        meridiano_light_master: (x: number, y: number, width: number, height: number, step: number) => {
            if (!shadows || !tone) return 0
            const tile = shadows.master(lamps, tone, [x, y, width, height], step)
            reached = [tile.lamps, tile.walls]
            return emitLight(tile.data)
        },
        meridiano_light_channels: (x: number, y: number, width: number, height: number, step: number) =>
            shadows ? emitLight(new Uint8Array(shadows.channels(lamps, [x, y, width, height], step).buffer as ArrayBuffer)) : 0,
        meridiano_light_reached: (what: number) => reached[what],
        meridiano_light_clear: () => void (shadows = tone = undefined),
        meridiano_sight_buffer: (length: number) => (length <= lights.length ? 25600 : 0),
        meridiano_sight_walls: (count: number) => {
            sight = classicCore.sight.prepare(readWalls(count))
            eyes = []
            torches = []
            return 1
        },
        meridiano_sight_place: (count: number, watching: number) => {
            const list = readLamps(count)
            if (watching) eyes = list.map(({ origin, radius, bright, direction, angle }) => ({ origin, radius, direction, angle, dark: bright }))
            else torches = list
            return Number(!!sight)
        },
        meridiano_sight_area: (x: number, y: number, width: number, height: number, step: number) => {
            if (!sight) return 0
            const tile = sight.area(eyes, torches, [x, y, width, height], step)
            beheld = [tile.sources, tile.walls]
            return emitSight(tile.channels, tile.mask)
        },
        meridiano_sight_mask: () => seenAt,
        meridiano_sight_reached: (what: number) => beheld[what],
        meridiano_sight_clear: () => void (sight = undefined),
        meridiano_fog_buffer: (length: number) => {
            if (length > FOG_ROOM) return 0
            fogAt = length <= 65536 ? FOG_SMALL : FOG_AT
            const missing = fogAt + length - memory.buffer.byteLength
            if (missing > 0) {
                memory.grow(Math.ceil(missing / 65536))
                views()
            }
            fogged = length
            return fogAt
        },
        meridiano_fog_discover: (width: number, height: number) =>
            foggy(TILE + width * height, (room) => (room.set(classicCore.fog.discover(room.slice(TILE), width, height)), 1)),
        meridiano_fog_merge: (remove: number) =>
            foggy(TILE * 2, (room) => {
                const { tile, changed } = classicCore.fog.merge(room.slice(0, TILE), room.slice(TILE), !!remove)
                room.set(tile)
                return 1 + Number(changed)
            }),
        meridiano_fog_alpha: (width: number, height: number) =>
            foggy(TILE + width * height * 4, (room) => (room.set(classicCore.fog.alpha(room.slice(0, TILE), width, height), TILE), 1)),
        meridiano_fog_darken: (points: number) =>
            foggy(points * 8, (room) => {
                const part = (at: number) => new Uint8ClampedArray(room.slice(at, at + points * 4).buffer)
                room.set(classicCore.fog.darken(part(0), part(points * 4)))
                return 1
            }),
        meridiano_fog_shape: (count: number, radius: number, width: number, height: number, top: number) => {
            const bytes = Math.ceil(width / 256) * TILE
            return foggy(bytes + count * 16, (room) => {
                const input = new DataView(memory.buffer, fogAt + bytes),
                    points = Array.from({ length: count }, (_, i) => ({ x: input.getFloat64(i * 16, true), y: input.getFloat64(i * 16 + 8, true) }))
                room.fill(0, 0, bytes)
                for (const [key, tile] of classicCore.fog.shape({ points, radius }, width, height)) {
                    const [x, y] = key.split(":").map(Number)
                    if (y === top) room.set(tile, (x / 256) * TILE)
                }
                return 1
            })
        },
        meridiano_fog_clear: () => void (fogged = 0),
        ...patch,
    } as unknown as WebAssembly.Exports
}
