import type { ClientSession } from "mongoose"
import type { Grid } from "../maps/schema"
import type { Token, View } from "../tokens/schema"
import { Tokens } from "../models/tokens"
import { daylight, normal } from "../vision/schema"
import { eligible, lightField, observerField, perceive, perception } from "../vision/perception"
import { spatialIndex } from "../barriers/collision"
import { tokenAccess } from "./token-access"
import { readBarrierGeometry, type Scope } from "./barrier-scenes"
import { projectPointToSegment, resolveSightSegments, resolveVoidSegments, span, wallKind, wallsOf } from "../barriers/geometry"
import type { Graph, Segment } from "../barriers/schema"
import type { Portal } from "../barriers/schema"
import { shapeWorldPoints, shapeBounds } from "../drawings/geometry"
import type { Shape } from "../drawings/schema"
import type { Visual } from "../tools/schema"
import type { Point } from "../maps/geometry"
import { followers, type Member } from "../tokens/groups"
import { encodeWalls, litLamp, sceneView } from "../vision/scene"
export function visibleShape(view: Pick<Perspective, "path" | "grid">, shape: Shape) {
    if (!view.path(shape.points) || !view.path(shapeWorldPoints(shape))) return false
    if (shape.kind === "circle" || shape.kind === "ellipse" || shape.kind === "measure" || shape.fill) {
        const { min, max } = shapeBounds(shape, view.grid)
        return view.path([min, { x: min.x, y: max.y }, max, { x: max.x, y: min.y }, min])
    }
    return true
}
export function visibleVisual(view: Pick<Perspective, "sees" | "path" | "grid">, value: Visual) {
    return "at" in value ? view.sees(value.at) : "shape" in value ? visibleShape(view, value.shape) : view.path(value.points)
}
export type Perspective = ReturnType<ReturnType<typeof projectScene>>
type Previous = { dependencies: string; computed: ReturnType<typeof perception> }
/** O que decide se um ponto, um traço ou um token chega ao destinatário, na percepção confirmada ou na de um arraste. */
export type Sight = Pick<Perspective, "sees" | "path" | "grid" | "shows" | "emits" | "revealed">
type Move = { id: string; revision: number; position: Point }
export function knownDoor(view: Perspective, d: Portal) {
    return view.sees({ x: (d.a.x + d.b.x) / 2, y: (d.a.y + d.b.y) / 2 })
}
export function projectScene(list: Token[], access: Awaited<ReturnType<typeof tokenAccess>>, graph: Graph, grid: Grid) {
    const ambient = graph.ambient ?? daylight,
        segments = resolveSightSegments(graph)
    const sources = list.map((t) => {
        const link = access(t)
        return { ...t, public: link.public, responsible: link.responsible, missing: link.missing }
    })
    const byId = new Map(sources.map((t) => [t.id, t]))
    let index: ReturnType<typeof spatialIndex> | undefined
    /** Campos das fontes paradas. A chave é o próprio objeto: uma fonte em movimento é sempre outro. */
    const eyes = new WeakMap<object, ReturnType<typeof observerField>>(),
        lamps = new WeakMap<object, ReturnType<typeof lightField>>()
    function kept<T>(cache: WeakMap<object, T>, source: object, build: () => T) {
        let value = cache.get(source)
        if (!value) cache.set(source, (value = build()))
        return value
    }
    let encoded: ReturnType<typeof encodeWalls> | undefined, edges: ReturnType<typeof encodeWalls> | undefined
    // Compare a parede inteira e cada vão separadamente: uma porta distante pode
    // dividir um segmento longo que passa junto do observador.
    // Só as que tapam a visão: trocar o tipo de uma parede, sem mexer nas coordenadas, também muda o que se percebe (DND-162).
    const walls = wallsOf({ ...graph, walls: graph.walls.filter((w) => wallKind(w) === "solid") })
    const openings = graph.doors.flatMap((d) => (d.open && !d.locked && walls.has(d.wall) ? [span(walls.get(d.wall)!, d)] : []))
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
        const scopeKey = JSON.stringify([v.base, v.tone, v.observers, lights, [...v.observers, ...lights].map((o) => o.segments())])
        const observes = (t: (typeof sources)[number]) => !owner && eligible(t, member, ambient.shared)
        const shared = {
            /** O token aparece para o destinatário com o centro em `position`. */
            shows: (id: string, position: Point) => {
                const t = byId.get(id)
                return !!t && v.finds(t, position)
            },
            /** O token ilumina ou enxerga pelo destinatário, então está na cena entregue a ele. */
            emits: (id: string) => {
                const t = byId.get(id)
                return !!t && (!!litLamp(t) || observes(t))
            },
            revealed: (): View[] => [],
            grid,
        }
        /**
         * Percepção com as posições validadas dos arrastes em curso, só em memória. Posição de uma revisão anterior do
         * token não vale, e sem nenhuma válida não há percepção provisória. As fontes paradas reaproveitam o campo.
         */
        function during(moves: Move[]) {
            const at = new Map(moves.flatMap((m) => (byId.get(m.id)?.revision === m.revision ? [[m.id, m.position] as const] : [])))
            if (!at.size) return
            const tree = (index ??= spatialIndex(segments)),
                unit = grid.size / grid.distance
            const items = sources.map((t) => (at.has(t.id) ? { ...t, position: at.get(t.id)! } : t))
            const seen = perceive(
                {
                    observers: items.filter(observes).map((t) => kept(eyes, t, () => observerField(t, tree, unit))),
                    lights: items.flatMap((t) => {
                        const lamp = litLamp(t)
                        return lamp ? [kept(lamps, t, () => lightField(t, lamp, tree, unit))] : []
                    }),
                    base: v.base,
                    tone: v.tone,
                },
                member,
            )
            return {
                ...shared,
                sees: seen.sees,
                path: seen.path,
                shows: (id: string, position: Point) => {
                    const t = byId.get(id)
                    return !!t && seen.finds(t, position)
                },
                /** Tokens fora da visão confirmada que esta percepção alcança, na posição do arraste. */
                revealed: () =>
                    items.filter((t) => !v.ids.has(t.id) && seen.finds(t)).map((t) => access(t, { memberId: member, owner: false }).view),
            }
        }
        return {
            ...v,
            ...shared,
            during,
            /** Alguma dessas posições ainda é da revisão atual do token, ou seja, o arraste não foi gravado. */
            holds: (moves: Move[]) => moves.some((m) => byId.get(m.id)?.revision === m.revision),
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
            /** Acompanhantes do grupo, inclusive os ocultos. Uso interno da sala: filtre por destinatário antes de enviar. */
            carried: (picked: Member[]) =>
                followers(
                    sources,
                    picked.flatMap((t) => byId.get(t.id) ?? []),
                ).map(({ id, revision, position }) => ({ id, revision, position })),
            /** Luzes e observadores para o navegador do destinatário. `keyOf` troca o id por um código opaco. */
            scene: (keyOf: (id: string) => string) => sceneView(sources, ambient, v.ids, (id) => observes(byId.get(id)!), keyOf),
            walls: () => (encoded ??= encodeWalls(segments)),
            /** Beiradas de vazio: o navegador do jogador para o token nelas, sem escurecer o outro lado. */
            voids: () => (edges ??= encodeWalls(resolveVoidSegments(graph))),
            scopeKey,
            grid,
            ambient,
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
