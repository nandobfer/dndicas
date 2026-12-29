import type { EngineCore, GridParams, Lamp, Point, Reach, ScaleParams, Trail } from "@/features/vtt-engine/contracts"
import { spatialIndex, validPrefix } from "../barriers/collision"
import { classicSpace } from "./classic-movement"
import { segmentTest } from "../vision/scene"
import { cellAtPoint, gridToWorld, worldToGrid } from "../maps/geometry"
import { initialGrid, type Grid } from "../maps/schema"
import { planRegions } from "../maps/regions"
import { measurePath, measureStep } from "../tools/measurements"
import { snapPoint } from "../tools/snapping"
import { field } from "../vision/geometry"
import { lightChannels, touches, type LightSource } from "../vision/light-channels"
import { paintMaster } from "../vision/master-light"

const gridOf = (params: GridParams | ScaleParams): Grid => ({ ...initialGrid, enabled: true, ...params })
const path = (scale: ScaleParams, points: readonly Point[]) => {
    const { segments, total } = measurePath(gridOf(scale), [...points])
    return { segments: segments.map((s) => s.length), total }
}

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
    light: {
        prepare(segments) {
            const tree = spatialIndex(segments)
            /** Mover uma fonte não refaz as sombras das outras. */
            const known = new WeakMap<Lamp, LightSource & Pick<ReturnType<typeof field>, "segments">>()
            const source = (lamp: Lamp) => {
                let own = known.get(lamp)
                if (!own) known.set(lamp, (own = { ...lamp, ...field(lamp.origin, lamp.radius, lamp.direction, lamp.angle, tree) }))
                return own
            }
            return {
                master(lamps, tone, rect, step) {
                    const near = lamps.filter((lamp) => touches(lamp, rect)).map(source)
                    return { ...paintMaster(near, tone, rect, step), lamps: near.length, walls: near.reduce((sum, l) => sum + l.segments().length, 0) }
                },
                channels: (lamps, rect, step) => lightChannels(lamps.map(source), rect, step),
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
