import type { ClientSession } from "mongoose"
import type { Grid } from "../maps/schema"
import type { Token } from "../tokens/schema"
import { Tokens } from "../models/tokens"
import { daylight } from "../vision/schema"
import { perception } from "../vision/perception"
import { tokenAccess } from "./token-access"
import { readBarrierGeometry, type Scope } from "./barrier-scenes"
import { resolveBlockingSegments } from "../barriers/geometry"
import type { Graph } from "../barriers/schema"
import type { Portal } from "../barriers/schema"
import { shapeWorldPoints, shapeBounds } from "../drawings/geometry"
import type { Shape } from "../drawings/schema"
import type { Visual } from "../tools/schema"
import type { Point } from "../maps/geometry"
import { spatialIndex } from "../barriers/collision"
import { field } from "../vision/geometry"
import { falloff } from "../vision/perception"
export function visibleShape(view: Perspective, shape: Shape) {
    if (!view.path(shape.points) || !view.path(shapeWorldPoints(shape))) return false
    if (shape.kind === "circle" || shape.kind === "ellipse" || shape.kind === "measure" || shape.fill) {
        const { min, max } = shapeBounds(shape, view.grid)
        return view.path([min, { x: min.x, y: max.y }, max, { x: max.x, y: min.y }, min])
    }
    return true
}
export function visibleVisual(view: Perspective, value: Visual) {
    return "at" in value ? view.sees(value.at) : "shape" in value ? visibleShape(view, value.shape) : view.path(value.points)
}
export type Perspective = ReturnType<ReturnType<typeof projectScene>>
export function knownDoor(view: Perspective, d: Portal) {
    return view.sees({ x: (d.a.x + d.b.x) / 2, y: (d.a.y + d.b.y) / 2 })
}
export function projectScene(list: Token[], access: Awaited<ReturnType<typeof tokenAccess>>, graph: Graph, grid: Grid) {
    const ambient = graph.ambient ?? daylight,
        segments = resolveBlockingSegments(graph)
    const sources = list.map((t) => {
        const link = access(t)
        return { ...t, public: link.public, responsible: link.responsible, missing: link.missing }
    })
    const geometryKey = JSON.stringify(segments)
    const tree = spatialIndex(segments),
        byId = new Map(sources.map((t) => [t.id, t])),
        unit = grid.size / grid.distance
    return (member: string, owner = false) => {
        const started = performance.now()
        const v = perception(sources, segments, grid, ambient, member, owner)
        // Somente amostras da luz já perceptível. Um arraste cancelável não libera pixels nem novos ocupantes.
        function glow(moves: { id: string; position: Point }[]) {
            const images = []
            for (const { id, position } of moves) {
                const t = byId.get(id),
                    light = t?.light
                if (!t || !v.ids.has(id) || !light?.enabled || !light.intensity || !v.sees(position)) continue
                const radius = (light.bright + light.dim) * unit,
                    step = (2 * radius) / 40,
                    beam = field(position, radius, t.rotation + light.direction, light.angle, tree)
                const data = Buffer.alloc(40 * 40 * 4),
                    rgb = parseInt(light.color.slice(1), 16)
                for (let i = 0; i < 1600; i++) {
                    const p = { x: position.x + ((i % 40) - 19.5) * step, y: position.y + (Math.floor(i / 40) - 19.5) * step }
                    const r = beam.distance(p)
                    if (!Number.isFinite(r) || !v.sees(p)) continue
                    data.writeUInt32BE(
                        ((rgb << 8) | Math.round(110 * light.intensity * falloff(r, light.bright * unit, radius))) >>> 0,
                        i * 4,
                    )
                }
                images.push({ x: position.x - radius, y: position.y - radius, size: radius * 2, data: data.toString("base64") })
                if (images.length === 4) break
            }
            return images
        }
        return {
            ...v,
            glow,
            grid,
            ambient,
            geometryKey,
            calculationMs: performance.now() - started,
            objects: sources.length + v.lights.length + v.observers.length,
        }
    }
}
export async function readVision(scope: Scope, grid: Grid, session: ClientSession) {
    const rows = await Tokens.find(scope).select("live").session(session).lean(),
        list = rows.flatMap((r) => (r.live ? [r.live] : []))
    const access = await tokenAccess(scope.campaignId, "", false, list, session, "", 0)
    const { graph } = await readBarrierGeometry(scope, session)
    return projectScene(list, access, graph, grid)
}
