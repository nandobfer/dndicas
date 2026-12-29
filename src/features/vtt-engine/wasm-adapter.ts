import {
    capabilities,
    capabilityVersions,
    ENGINE_ABI,
    EngineFailure,
    MAP_BLOCK,
    MAX_MAP_REGIONS,
    type Capability,
    type EngineCore,
    type FailureReason,
    type GridParams,
    type MapPlan,
    type MapView,
    type Point,
    type ScaleParams,
    type Trail,
} from "./contracts"
import { crossed, measured, received, sent } from "./bridge"
import { collisionExports, createWasmCollision } from "./wasm-collision"
import { composeExports, createWasmCompose, verifyCompose } from "./wasm-compose"
import { createWasmMovement, movementExports } from "./wasm-movement"
import { createWasmLight, lightExports, verifyLight } from "./wasm-light"
import { createWasmFog, fogExports, verifyFog } from "./wasm-fog"
import { createWasmSight, sightExports, verifySight } from "./wasm-sight"

type Call = (...values: number[]) => number
const common = ["meridiano_abi", "meridiano_version", "meridiano_capability", "meridiano_max_points", "meridiano_buffer"] as const
const owned = {
    grid: ["meridiano_grid_set", "meridiano_grid_from_world", "meridiano_grid_to_world", "meridiano_grid_cell", "meridiano_grid_snap"],
    measurement: ["meridiano_measure_set", "meridiano_measure_path", "meridiano_trail_clear", "meridiano_trail_pop", "meridiano_trail_push", "meridiano_trail_reach"],
    collision: collisionExports,
    map: ["meridiano_map_plan"],
    movement: movementExports,
    light: lightExports,
    sight: sightExports,
    fog: fogExports,
    compose: composeExports,
} as const
type Name = (typeof common)[number] | (typeof owned)[Capability][number]
const diagonals = { simple: 0, alternating: 1, euclidean: 2 } as const
/** Cabeçalho e números por região, como em `meridiano_map_plan`. */
const MAP_HEAD = 3
const MAP_FIELDS = 6
const snaps = { center: 0, edges: 1 } as const

const turn = (degrees: number) => (degrees * Math.PI) / 180
const sameGrid = (a: GridParams, b: GridParams) => a.x === b.x && a.y === b.y && a.size === b.size && a.rotation === b.rotation
export const sameScale = (a: ScaleParams, b: ScaleParams) =>
    sameGrid(a, b) && a.enabled === b.enabled && a.distance === b.distance && a.diagonal === b.diagonal

/** Lê o plano do buffer. Contagem ou recorte fora do mapa invalida tudo: nenhuma região suspeita chega ao desenho. */
function readPlan(data: Float64Array, { width, height }: MapView): MapPlan {
    const [level, visible, count] = data
    const whole = (n: number, max: number) => Number.isInteger(n) && n >= 0 && n <= max
    if (!whole(level, 32) || !whole(count, MAX_MAP_REGIONS) || !whole(visible, count)) throw new EngineFailure("result")
    const size = MAP_BLOCK * 2 ** level
    const regions = Array.from({ length: count }, (_, i) => {
        const [col, row, x, y, w, h] = data.subarray(MAP_HEAD + i * MAP_FIELDS, MAP_HEAD + (i + 1) * MAP_FIELDS)
        const exact = whole(col, width) && whole(row, height) && x === col * size && y === row * size && w > 0 && h > 0 && w === Math.min(size, width - x) && h === Math.min(size, height - y)
        if (!exact) throw new EngineFailure("result")
        return { col, row, x, y, width: w, height: h }
    })
    return { level, visible, regions }
}

/**
 * Liga o binário ao contrato. Só passa números: grade e escala entram uma vez e ficam no núcleo até mudarem. Toda resposta recusada ou
 * que não seja um número lança `EngineFailure`, e quem chamou refaz a conta no motor clássico.
 */
export function createWasmCore(exports: WebAssembly.Exports): EngineCore {
    const has = (name: Name) => typeof exports[name] === "function"
    const memory = exports.memory
    if (!common.every(has) || !(memory instanceof WebAssembly.Memory)) throw new EngineFailure("artifact")
    const call = (name: Name, ...values: number[]) => {
        try {
            return crossed(() => (exports[name] as Call)(...values))
        } catch (error) {
            throw new EngineFailure("execution", { cause: error })
        }
    }
    const ask = (name: Name, ...values: number[]) => {
        if (call(name, ...values) !== 1) throw new EngineFailure("result")
    }
    if (call("meridiano_abi") !== ENGINE_ABI) throw new EngineFailure("version")
    const packed = call("meridiano_version"),
        maximum = call("meridiano_max_points"),
        out = maximum * 2,
        address = call("meridiano_buffer") >>> 0
    if (!maximum || address % 8 || address + maximum * 24 > memory.buffer.byteLength) throw new EngineFailure("artifact")
    let held: Float64Array | undefined
    // Se a memória crescer, a vista antiga fica vazia.
    const buffer = () => (held?.length ? held : (held = new Float64Array(memory.buffer, address, maximum * 3)))
    const finite = (value: number) => {
        if (!Number.isFinite(value)) throw new EngineFailure("result")
        return value
    }
    const pair = () => {
        received(16)
        return [finite(buffer()[0]), finite(buffer()[1])]
    }
    const point = (): Point => {
        const [x, y] = pair()
        return { x, y }
    }
    const reach = () => {
        const [segment, total] = pair()
        return { segment, total }
    }

    let grid: GridParams | undefined, scale: ScaleParams | undefined, active: Trail | undefined
    const applyGrid = (next: GridParams) => {
        if (grid && sameGrid(grid, next)) return
        grid = undefined
        ask("meridiano_grid_set", next.x, next.y, next.size, Math.cos(turn(next.rotation)), Math.sin(turn(next.rotation)))
        grid = { x: next.x, y: next.y, size: next.size, rotation: next.rotation }
    }
    const applyScale = (next: ScaleParams) => {
        if (scale && sameScale(scale, next)) return
        scale = active = undefined
        const { x, y, size, rotation, enabled, distance, diagonal } = next
        ask("meridiano_measure_set", x, y, size, Math.cos(turn(rotation)), Math.sin(turn(rotation)), Number(enabled), distance, diagonals[diagonal])
        scale = { x, y, size, rotation, enabled, distance, diagonal }
    }
    const core: EngineCore = {
        kind: "rust",
        version: `${packed >>> 16}.${(packed >>> 8) & 255}.${packed & 255}`,
        memory: () => memory.buffer.byteLength,
        problem: (capability) => problems[capability],
        grid: {
            toWorld(g, p) {
                applyGrid(g)
                ask("meridiano_grid_to_world", p.x, p.y)
                return point()
            },
            toGrid(g, p) {
                applyGrid(g)
                ask("meridiano_grid_from_world", p.x, p.y)
                return point()
            },
            cell(g, p) {
                applyGrid(g)
                ask("meridiano_grid_cell", p.x, p.y)
                return point()
            },
            snap(g, p, mode, zoom) {
                applyGrid(g)
                ask("meridiano_grid_snap", p.x, p.y, snaps[mode], zoom)
                return point()
            },
        },
        measurement: {
            path(s, points) {
                if (points.length < 2 || points.length > maximum) throw new EngineFailure("result")
                applyScale(s)
                const view = buffer()
                points.forEach((p, i) => {
                    view[i * 2] = p.x
                    view[i * 2 + 1] = p.y
                })
                sent(points.length * 16)
                ask("meridiano_measure_path", points.length)
                received(points.length * 8)
                return { total: finite(buffer()[out]), segments: Array.from(buffer().subarray(out + 1, out + points.length), finite) }
            },
            trail(s) {
                const fixed: Point[] = []
                /** O núcleo guarda uma trajetória por vez. Se outra tomou o lugar, esta volta a partir dos vértices. */
                const resume = () => {
                    applyScale(s)
                    if (active === trail) return
                    call("meridiano_trail_clear")
                    for (const p of fixed) ask("meridiano_trail_push", p.x, p.y)
                    active = trail
                }
                const trail: Trail = {
                    push(p) {
                        resume()
                        ask("meridiano_trail_push", p.x, p.y)
                        fixed.push({ x: p.x, y: p.y })
                        return reach()
                    },
                    pop() {
                        if (!fixed.length) return
                        resume()
                        ask("meridiano_trail_pop")
                        fixed.pop()
                    },
                    reach(tip) {
                        resume()
                        ask("meridiano_trail_reach", tip.x, tip.y)
                        return reach()
                    },
                }
                return trail
            },
        },
        collision: createWasmCollision(call, memory),
        light: createWasmLight(call, memory),
        sight: createWasmSight(call, memory),
        fog: createWasmFog(call, memory),
        compose: createWasmCompose((count) => call("meridiano_compose_plan", count), buffer),
        map: {
            plan(view, previous) {
                const { width, height, x, y, zoom, viewWidth, viewHeight, density } = view
                ask("meridiano_map_plan", width, height, x, y, zoom, viewWidth, viewHeight, density, previous ?? -1)
                const answer = readPlan(buffer(), view)
                received((MAP_HEAD + answer.regions.length * MAP_FIELDS) * 8)
                return answer
            },
        },
        movement: createWasmMovement(call, memory),
    }
    const problems = Object.fromEntries(
        capabilities.map((capability, code) => [
            capability,
            !owned[capability].every(has) || call("meridiano_capability", code) !== capabilityVersions[capability] ? "capability" : verify(core, capability),
        ]),
    ) as Record<Capability, FailureReason | null>
    // Só depois da conferência: a conta de teste não é trabalho da mesa.
    return { ...core, ...Object.fromEntries(capabilities.map((capability) => [capability, measured(core[capability], opens[capability])])) }
}

/** Operações que devolvem um objeto com operações próprias. */
const opens: Partial<Record<Capability, readonly string[]>> = { measurement: ["trail"], collision: ["prepare"], light: ["prepare"], sight: ["prepare"], movement: ["open"] }

/** Conta curta de resultado conhecido: um binário que carrega e responde errado não chega à mesa. */
function verify(core: EngineCore, capability: Capability): FailureReason | null {
    const grid = { x: 10, y: -20, size: 50, rotation: 0 }
    try {
        if (capability === "grid") {
            const center = core.grid.snap(grid, { x: 62, y: -18 }, "center", 1),
                cross = core.grid.snap(grid, { x: 62, y: -18 }, "edges", 1)
            return center.x === 85 && center.y === 5 && cross.x === 60 && cross.y === -20 ? null : "artifact"
        }
        if (capability === "collision") {
            const token = { position: { x: 25, y: 50 }, rotation: 0, circle: true, size: { width: 1, height: 1 } },
                wall = core.collision.prepare([{ a: { x: 100, y: 0 }, b: { x: 100, y: 100 } }])
            // Encostar passa, atravessar não, e contornar por baixo passa.
            const straight = wall.prefix([token], [{ x: 50, y: 0 }, { x: 200, y: 0 }], 50, { x: 0, y: 0 }),
                around = wall.prefix([token], [{ x: 0, y: 200 }, { x: 200, y: 200 }], 50, { x: 0, y: 0 }),
                crossed = wall.crosses(token.position, { x: 200, y: 50 })
            wall.release()
            return straight === 1 && around === 2 && crossed ? null : "artifact"
        }
        if (capability === "light") return verifyLight(core.light) ? null : "artifact"
        if (capability === "sight") return verifySight(core.sight) ? null : "artifact"
        if (capability === "fog") return verifyFog(core.fog) ? null : "artifact"
        if (capability === "compose") return verifyCompose(core.compose) ? null : "artifact"
        if (capability === "map") {
            const { level, visible, regions } = core.map.plan({ width: 1500, height: 700, x: 0, y: 0, zoom: 0.5, viewWidth: 400, viewHeight: 400, density: 1 }, null)
            return level === 1 && visible === 1 && regions.length === 2 && regions[1].x === 1024 && regions[1].width === 476 ? null : "artifact"
        }
        if (capability === "movement") {
            const space = core.movement.open(),
                size = { width: 1, height: 1 }
            space.apply({
                revision: 1,
                lot: 1,
                replace: true,
                upserts: [
                    { key: 1, group: 1, position: { x: 25, y: 50 }, size },
                    { key: 2, group: 1, position: { x: 75, y: 50 }, size },
                ],
                removed: [],
            })
            const held = space.grab([{ key: 2, position: { x: 75, y: 50 }, size }]),
                moved = space.carry({ x: 10, y: -5 }),
                end = space.land(grid, { x: 62, y: -18 })
            space.follow(1, 100, [{ from: { x: 0, y: 0 }, to: { x: 10, y: 20 } }])
            const [half] = space.sample(150, 100)
            space.clear()
            const right = held.join() === "2,1" && moved[0].x === 85 && moved[1].x === 35 && moved[1].y === 45
            return right && end.x === 85 && end.y === 5 && half.x === 5 && half.y === 10 ? null : "artifact"
        }
        const path = core.measurement.path({ ...grid, enabled: true, distance: 1.5, diagonal: "alternating" }, [
            { x: 10, y: -20 },
            { x: 60, y: 30 },
            { x: 110, y: 80 },
        ])
        return path.total === 4.5 && path.segments[0] === 1.5 && path.segments[1] === 3 ? null : "artifact"
    } catch {
        return "artifact"
    }
}
