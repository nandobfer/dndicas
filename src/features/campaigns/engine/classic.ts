import type { EngineCore, GridParams, Lamp, Point, Reach, ScaleParams, Segment, Trail, Watcher } from "@/features/vtt-engine/contracts"
import { spatialIndex, validPrefix } from "../barriers/collision"
import { classicCompose } from "./classic-compose"
import { classicFog } from "./classic-fog"
import { classicSpace } from "./classic-movement"
import { segmentTest } from "../vision/scene"
import { cellAtPoint, gridToWorld, worldToGrid } from "../maps/geometry"
import { initialGrid, type Grid } from "../maps/schema"
import { planRegions } from "../maps/regions"
import { measurePath, measureStep } from "../tools/measurements"
import { snapPoint } from "../tools/snapping"
import { field } from "../vision/geometry"
import { lightChannels, reduced, touches } from "../vision/light-channels"
import { paintMaster } from "../vision/master-light"
import { sightRaster } from "../vision/raster"

const gridOf = (params: GridParams | ScaleParams): Grid => ({ ...initialGrid, enabled: true, ...params })
const path = (scale: ScaleParams, points: readonly Point[]) => {
    const { segments, total } = measurePath(gridOf(scale), [...points])
    return { segments: segments.map((s) => s.length), total }
}

/** Campo de cada fonte ou observador, guardado pelo objeto: mover um não refaz as sombras dos outros. */
function fieldsOn(segments: Segment[]) {
    const tree = spatialIndex(segments),
        known = new WeakMap<object, unknown>()
    return <T extends Pick<Lamp, "origin" | "radius" | "direction" | "angle">>(item: T) => {
        const build = () => ({ ...item, ...field(item.origin, item.radius, item.direction, item.angle, tree) })
        let own = known.get(item) as ReturnType<typeof build> | undefined
        if (!own) known.set(item, (own = build()))
        return own
    }
}
const wallsOf = (near: { segments: () => unknown[] }[]) => near.reduce((sum, f) => sum + f.segments().length, 0)

/** As funções da mesa pelo mesmo contrato do Rust. São a referência: nenhuma conta é feita aqui. */
export const classicCore: EngineCore = {
    kind: "classic",
    version: null,
    problem: () => null,
    memory: () => null,
    grid: {
        toWorld: (g, p) => gridToWorld(gridOf(g), p),
        toGrid: (g, p) => worldToGrid(gridOf(g), p),
        cell: (g, p) => cellAtPoint(gridOf(g), p),
        snap: (g, p, mode, zoom) => snapPoint(gridOf(g), p, mode, zoom),
    },
    collision: {
        prepare(segments) {
            let tree: ReturnType<typeof spatialIndex> | undefined
            const index = () => (tree ??= spatialIndex(segments))
            return {
                settle() {
                    if (tree) return false
                    index()
                    return true
                },
                prefix: (bodies, path, cell, start) => validPrefix(bodies, path, cell, index(), start),
                crosses: (a, b) => segmentTest(index())(a, b),
                release: () => void (tree = undefined),
            }
        },
    },
    map: { plan: planRegions },
    movement: { open: classicSpace },
    fog: classicFog,
    compose: classicCompose,
    light: {
        prepare(segments) {
            const source = fieldsOn(segments)
            return {
                master(lamps, tone, rect, step) {
                    const near = lamps.filter((lamp) => touches(lamp, rect)).map((lamp) => source(lamp))
                    return { ...paintMaster(near, tone, rect, step), lamps: near.length, walls: wallsOf(near) }
                },
                channels: (lamps, rect, step) => lightChannels(lamps.map((lamp) => source(lamp)), rect, step),
                release() {},
            }
        },
    },
    sight: {
        prepare(segments) {
            const placed = fieldsOn(segments)
            return {
                area(watchers: readonly Watcher[], lamps, rect, step) {
                    const near = <T extends Watcher | Lamp>(list: readonly T[]) => list.filter((item) => touches(item, rect)).map((item) => placed(item)),
                        observers = near(watchers),
                        lights = near(lamps),
                        mask = sightRaster(observers, rect, step)
                    return { mask, channels: lightChannels(lights, rect, step, mask), ...reduced(rect, step), sources: observers.length + lights.length, walls: wallsOf(observers) + wallsOf(lights) }
                },
                release() {},
            }
        },
    },
    measurement: {
        path,
        trail(scale): Trail {
            const grid = gridOf(scale)
            /** Cada vértice guarda o acumulado até ele: a ponta custa um trecho, seja qual for o tamanho da trajetória. */
            const fixed: { at: Point; total: number; prior: number }[] = []
            const step = (p: Point) => {
                const from = fixed.at(-1)
                if (!from) return { segment: 0, total: 0, prior: 0 }
                const { length, prior } = measureStep(grid, from.at, p, from.prior)
                return { segment: length, total: from.total + length, prior }
            }
            return {
                push(p): Reach {
                    const { segment, total, prior } = step(p)
                    fixed.push({ at: { x: p.x, y: p.y }, total, prior })
                    return { segment, total }
                },
                pop: () => void fixed.pop(),
                reach(tip): Reach {
                    const { segment, total } = step(tip)
                    return { segment, total }
                },
            }
        },
    },
}
