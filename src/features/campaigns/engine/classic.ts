import type { EngineCore, GridParams, Point, Reach, ScaleParams, Trail } from "@/features/vtt-engine/contracts"
import { cellAtPoint, gridToWorld, worldToGrid } from "../maps/geometry"
import { initialGrid, type Grid } from "../maps/schema"
import { measurePath } from "../tools/measurements"
import { snapPoint } from "../tools/snapping"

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
    measurement: {
        path,
        trail(scale): Trail {
            const fixed: Point[] = []
            const reach = (tip: Point): Reach => {
                const { segments, total } = path(scale, [...fixed, tip])
                return { segment: segments.at(-1) ?? 0, total }
            }
            return {
                push(p) {
                    const result = reach(p)
                    fixed.push(p)
                    return result
                },
                pop: () => void fixed.pop(),
                reach,
            }
        },
    },
}
