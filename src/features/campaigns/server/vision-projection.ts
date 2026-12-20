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
    const byId = new Map(sources.map((t) => [t.id, t]))
    return (member: string, owner = false) => {
        const started = performance.now()
        const v = perception(sources, segments, grid, ambient, member, owner)
        const overlaps = (l: (typeof v.lights)[number]) =>
            v.observers.some((o) => Math.hypot(o.origin.x - l.origin.x, o.origin.y - l.origin.y) <= o.radius + l.radius)
        const lights = v.lights.filter(overlaps)
        const geometryKey = JSON.stringify(
            [...v.observers, ...lights].map((o) => o.blockers(o.origin.x - o.radius, o.origin.y - o.radius, 2 * o.radius)),
        )
        const scopeKey = JSON.stringify([v.base, v.tone, v.observers, lights, geometryKey])
        const movingLight = ({ id, position }: { id: string; position: Point }) =>
            byId.get(id)?.light?.enabled && v.ids.has(id) && v.sees(position)
        function preview(moves: { id: string; position: Point }[]) {
            const positions = new Map(moves.filter(movingLight).map((m) => [m.id, m.position]))
            if (!positions.size) return
            const next = sources.map((t) => (positions.has(t.id) ? { ...t, position: positions.get(t.id)! } : t))
            // Só substitui as luzes. Observadores e ocupantes permanecem na posição confirmada.
            return perception(next, segments, grid, ambient, member, owner).lights.filter(overlaps)
        }
        return {
            ...v,
            lights,
            preview,
            movingLight,
            scopeKey,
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
