import type { ClientSession } from "mongoose"
import type { Grid } from "../maps/schema"
import type { Token } from "../tokens/schema"
import { Tokens } from "../models/tokens"
import { daylight, normal } from "../vision/schema"
import { eligible, lightFields, perception } from "../vision/perception"
import { spatialIndex } from "../barriers/collision"
import { tokenAccess } from "./token-access"
import { readBarrierGeometry, type Scope } from "./barrier-scenes"
import { projectPointToSegment, resolveBlockingSegments, span, wallsOf } from "../barriers/geometry"
import type { Graph, Segment } from "../barriers/schema"
import type { Portal } from "../barriers/schema"
import { shapeWorldPoints, shapeBounds } from "../drawings/geometry"
import type { Shape } from "../drawings/schema"
import type { Visual } from "../tools/schema"
import type { Point } from "../maps/geometry"
import { followers, type Member } from "../tokens/groups"
import { encodeWalls, sceneView } from "../vision/scene"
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
type Previous = { dependencies: string; computed: ReturnType<typeof perception> }
/** `lead`: token pego que conduz este acompanhante do grupo; a luz de um membro oculto segue quem o destinatário acompanha. */
type LightMove = { id: string; position: Point; sender?: string; lead?: { id: string; position: Point } }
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
    let previewIndex: ReturnType<typeof spatialIndex> | undefined
    let encoded: ReturnType<typeof encodeWalls> | undefined
    // Compare a parede inteira e cada vão separadamente: uma porta distante pode
    // dividir um segmento longo que passa junto do observador.
    const walls = wallsOf(graph)
    const openings = graph.doors.filter((d) => d.open && !d.locked).map((d) => span(walls.get(d.wall)!, d))
    function dependencies(member: string) {
        const unit = grid.size / grid.distance
        const observers = sources.filter((t) => eligible(t, member, ambient.shared))
        const fields = observers.map((t) => ({ center: t.position, radius: (t.sight ?? normal).range * unit }))
        const near = (p: Point, extra = 0) =>
            fields.some(({ center, radius }) => Math.hypot(p.x - center.x, p.y - center.y) <= radius + extra + 1e-7)
        const occupants = sources.filter((t) => t.public && ((t.kind === "character" && t.responsible === member) || near(t.position)))
        const lights = sources.flatMap((t) => {
            if (!t.light?.enabled || !t.light.intensity || t.missing) return []
            const radius = (t.light.bright + t.light.dim) * unit
            return near(t.position, radius) ? [{ center: t.position, radius, light: t.light, rotation: t.rotation }] : []
        })
        const affected = [...fields, ...lights]
        const local = (s: Segment) => affected.some(({ center, radius }) => projectPointToSegment(center, s).distance <= radius + 1e-7)
        return JSON.stringify([
            member,
            ambient,
            grid,
            observers.map((t) => [t.id, t.position, t.rotation, t.sight]),
            occupants.map((t) => [t.id, t.position, t.kind, t.responsible]),
            lights,
            [...walls.values()].filter(local),
            openings.filter(local),
        ])
    }
    return (member: string, owner = false, previous?: Previous) => {
        const started = performance.now()
        const key = owner ? "" : dependencies(member)
        const reuse = !owner && previous?.dependencies === key
        const v = reuse ? previous.computed : perception(sources, segments, grid, ambient, member, owner)
        const overlaps = (l: (typeof v.lights)[number]) =>
            v.observers.some((o) => Math.hypot(o.origin.x - l.origin.x, o.origin.y - l.origin.y) <= o.radius + l.radius)
        const lights = v.lights.filter(overlaps)
        const geometryKey = JSON.stringify(
            [...v.observers, ...lights].map((o) => o.blockers(o.origin.x - o.radius, o.origin.y - o.radius, 2 * o.radius)),
        )
        const scopeKey = JSON.stringify([v.base, v.tone, v.observers, lights, geometryKey])
        const follows = (id: string, position: Point, sender?: string) => {
            const t = byId.get(id)
            return (
                !!t &&
                v.ids.has(id) &&
                (v.sees(position) || (sender === member && access(t, { memberId: member, owner: false }).view.canMove))
            )
        }
        const hidden = (id: string) => byId.has(id) && !v.ids.has(id)
        /** O destinatário acompanha o movimento desta luz, pelo próprio emissor ou por quem o conduz. */
        const followed = ({ id, position, sender, lead }: LightMove) =>
            follows(id, position, sender) || (!!lead && follows(lead.id, lead.position, sender))
        // Com emissor e condutor ocultos, só o efeito nos pixels já autorizados muda, como na soltura.
        const movingLight = (move: LightMove) => {
            const t = byId.get(move.id)
            // Mesmo descarte de `lightFields`: fonte apagada não abre prévia.
            if (!t?.light?.enabled || !t.light.intensity || t.missing) return false
            return followed(move) || (!!move.lead && hidden(move.id) && hidden(move.lead.id))
        }
        function preview(moves: LightMove[]) {
            const positions = new Map(moves.filter(movingLight).map((m) => [m.id, m.position]))
            if (!positions.size) return
            const next = sources.map((t) => (positions.has(t.id) ? { ...t, position: positions.get(t.id)! } : t))
            // Só substitui as luzes. Observadores e ocupantes permanecem na posição confirmada.
            return lightFields(next, (previewIndex ??= spatialIndex(segments)), grid.size / grid.distance).filter(overlaps)
        }
        return {
            ...v,
            // Identidade privada, estável durante deslocamentos do mesmo observador.
            observerIds: owner
                ? ""
                : JSON.stringify(
                      sources
                          .filter((t) => eligible(t, member, ambient.shared))
                          .map((t) => t.id)
                          .sort(),
                  ),
            dependencies: key,
            computed: v,
            lights,
            preview,
            movingLight,
            followed,
            /** Acompanhantes do grupo, inclusive os ocultos. Uso interno da sala: filtre por destinatário antes de enviar. */
            carried: (picked: Member[]) =>
                followers(
                    sources,
                    picked.flatMap((t) => byId.get(t.id) ?? []),
                ).map(({ id, revision, position }) => ({ id, revision, position })),
            /** Luzes e observadores para o navegador do destinatário. `keyOf` troca o id por um código opaco. */
            scene: (keyOf: (id: string) => string) =>
                sceneView(sources, ambient, v.ids, (id) => !owner && eligible(byId.get(id)!, member, ambient.shared), keyOf),
            walls: () => (encoded ??= encodeWalls(segments)),
            scopeKey,
            grid,
            ambient,
            geometryKey,
            calculationMs: performance.now() - started,
            objects: reuse ? 0 : sources.length + v.lights.length + v.observers.length,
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
