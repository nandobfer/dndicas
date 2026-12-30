import { readFileSync } from "node:fs"
import type { EngineCore, MapView, Point } from "@/features/vtt-engine/contracts"
import type { Grid } from "@/features/campaigns/maps/schema"
import { formatLength } from "@/features/campaigns/tools/measurements"
import { expect } from "vitest"

type Vectors = {
    zooms: number[]
    cases: {
        name: string
        grid: Grid
        points: { spot: Point; world: Point; grid: Point; cell: Point; center?: Point; edges?: Point[] }[]
        paths: { name: string; points: Point[]; segments: number[]; total: number; label: string }[]
    }[]
}
/** Os mesmos casos do teste em Rust. Regravar: `pnpm engine:vectors`, só ao acrescentar casos. */
export const vectors: Vectors = JSON.parse(readFileSync("tests/fixtures/vtt-engine/geometry.json", "utf8"))
/** O JSON não guarda o zero negativo. */
const plain = (value: unknown) => JSON.parse(JSON.stringify(value))

/** Igualdade exata: as contas seguem a mesma ordem e recebem o mesmo seno. */
export function checkVectors(core: EngineCore) {
    for (const { name, grid, points, paths } of vectors.cases) {
        for (const p of points) {
            const where = `${name} ${JSON.stringify(p.spot)}`
            expect(plain(core.grid.toWorld(grid, p.spot)), where).toEqual(p.world)
            expect(plain(core.grid.toGrid(grid, p.world)), where).toEqual(p.grid)
            expect(plain(core.grid.cell(grid, p.world)), where).toEqual(p.cell)
            if (p.center) expect(plain(core.grid.snap(grid, p.world, "center", 1)), where).toEqual(p.center)
            p.edges?.forEach((edge, i) => expect(plain(core.grid.snap(grid, p.world, "edges", vectors.zooms[i])), `${where} zoom ${vectors.zooms[i]}`).toEqual(edge))
        }
        for (const path of paths) {
            const where = `${name}, ${path.name}`,
                result = core.measurement.path(grid, path.points)
            expect(result, where).toEqual({ segments: path.segments, total: path.total })
            expect(formatLength(grid, result.total), where).toBe(path.label)
            const trail = core.measurement.trail(grid)
            path.points.slice(0, -1).forEach((p) => trail.push(p))
            // Um desvio desfeito não deixa resto no acumulado.
            trail.push({ x: 1, y: 2 })
            trail.pop()
            expect(trail.reach(path.points.at(-1)!), where).toEqual({ segment: path.segments.at(-1), total: path.total })
        }
    }
}

/** Regiões do mapa, repetidas em `meridiano-core/tests/map.rs`. */
type MapCase = { name: string; view: MapView; previous: number | null; level: number; visible: number; regions: number[][] }
export const mapVectors: MapCase[] = JSON.parse(readFileSync("tests/fixtures/vtt-engine/map.json", "utf8"))
export function checkMapVectors(core: EngineCore) {
    for (const { name, view, previous, ...expected } of mapVectors) {
        const { regions, ...plan } = core.map.plan(view, previous)
        expect({ ...plan, regions: regions.map((r) => [r.col, r.row, r.x, r.y, r.width, r.height]) }, name).toEqual(expected)
    }
}
