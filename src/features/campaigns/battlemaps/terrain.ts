import type { Point } from "../maps/geometry"
import { at, length, diff, projectPointToSegment } from "../barriers/geometry"
import type { Segment } from "../barriers/schema"
import { contours, INNER, lineOf, pathRings, regions, ringsOf } from "./contours"
import { isOpen } from "./environment"
import { BUILT, occupancy, ROCK } from "./open-plan"
import { isFree, type FreePlan, type Outline, type Plan } from "./plan-v2"
import type { FEATURE_KINDS } from "./problems"

/** Leitura única da planta, por retângulos ou por contornos (DND-158): prévia, arte, pedidos e posições partem da mesma forma. */

export type Box = { x: number; y: number; w: number; h: number }
export type Mark = {
    kind: "room" | "path" | "solid" | "feature" | "access" | "barrier"
    /** Tipo do elemento ou do acesso. */
    detail?: string
    name: string
    /** Construção vista pelo telhado (`true`) ou sem cobertura (`false`). Sem o campo, a planta não diz (DND-162). */
    roof?: boolean
    /** Um ponto dentro da forma: o meio do retângulo envolvente pode cair na rocha. */
    at: Point
    /** Só quando a forma é mesmo um retângulo. */
    box?: Box
}
export type FeatureKind = (typeof FEATURE_KINDS)[number]
export interface Surface {
    /** Alguém pode ficar com o centro aqui: há piso, e não rocha, construção fechada ou abismo. */
    stands: (p: Point) => boolean
    features: (p: Point) => FeatureKind[]
    /** Por onde se chega ao lugar. */
    arrivals: Point[]
}

const covers = ({ x, y, w, h }: Box, p: Point) => p.x > x && p.x < x + w && p.y > y && p.y < y + h
const inRing = (ring: Point[], { x, y }: Point) =>
    ring.reduce((odd, a, i) => {
        const b = ring[(i + ring.length - 1) % ring.length]!
        return a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x ? !odd : odd
    }, false)

/** Ponto mais folgado dentro da forma. */
export function anchorOf(row: Outline): Point {
    if (row.shape === "ellipse") return { x: row.x, y: row.y }
    if (row.shape === "rect") return { x: row.x + row.w / 2, y: row.y + row.h / 2 }
    const line = row.shape === "polygon" ? lineOf(row, true) : lineOf(row)
    if (row.shape !== "polygon") return middleOf(line)
    const xs = line.map((p) => p.x),
        ys = line.map((p) => p.y),
        [left, top] = [Math.min(...xs), Math.min(...ys)],
        [w, h] = [Math.max(...xs) - left, Math.max(...ys) - top]
    let best = line[0]!,
        room = -1
    for (let j = 1; j < 16; j++)
        for (let i = 1; i < 16; i++) {
            const p = { x: left + (w * i) / 16, y: top + (h * j) / 16 }
            if (!inRing(line, p)) continue
            const free = Math.min(...line.map((a, n) => projectPointToSegment(p, { a, b: line[(n + 1) % line.length]! }).distance))
            if (free > room + 1e-9) [best, room] = [p, free]
        }
    return best
}
/** Meio do percurso de uma linha. */
function middleOf(points: Point[]): Point {
    const sides = points.slice(1).map((b, i) => ({ a: points[i]!, b }))
    let left = sides.reduce((sum, s) => sum + length(diff(s.b, s.a)), 0) / 2
    for (const s of sides) {
        const size = length(diff(s.b, s.a))
        if (size && left <= size) return at(s, left / size)
        left -= size
    }
    return points[0]!
}

export function surfaceOf(plan: Plan, columns: number, rows: number): Surface {
    if (isFree(plan)) {
        const { area, portals } = contours(plan, columns, rows),
            features = plan.features.map((row) => ({ kind: row.kind, rings: ringsOf(row) }))
        const outside = portals.filter((row) => row.outer && plan.accesses[row.access]!.kind !== "secret")
        return {
            stands: (p) => area.walkable(area.zone(p)) && !area.chasm(p),
            features: (p) => features.filter((row) => (row.kind === "chasm" ? area.chasm(p) : row.rings.some((ring) => inRing(ring, p)))).map((row) => row.kind),
            // Em terreno aberto se chega por qualquer lado; ali só um ponto de chegada declarado importa.
            arrivals: [
                ...plan.accesses.filter((row) => (area.open ? row.kind === "arrival" : INNER.includes(row.kind))).flatMap(({ x, y }) => [[0, 0], [0.6, 0], [-0.6, 0], [0, 0.6], [0, -0.6]].map(([i, j]) => ({ x: x + i!, y: y + j! }))),
                ...outside.flatMap((s) => {
                    const v = diff(s.b, s.a),
                        k = 0.5 / (length(v) || 1),
                        p = at(s, 0.5)
                    return [{ x: p.x - v.y * k, y: p.y + v.x * k }, { x: p.x + v.y * k, y: p.y - v.x * k }]
                }),
            ],
        }
    }
    const cell = occupancy(plan, columns, rows),
        closed = !isOpen(plan.environment)
    return {
        stands: (p) => {
            const ground = cell ? cell(Math.floor(p.x), Math.floor(p.y)) : 0
            return ground !== BUILT && ground !== ROCK && (!closed || ground >= 0)
        },
        features: (p) => (plan.features ?? []).filter((row) => covers(row, p)).map((row) => row.kind),
        // Os dois lados do vão: só um deles é chão.
        arrivals: plan.openings
            .filter((row) => row.kind === "entry")
            .flatMap(({ axis, x, y, width }) => [-0.5, 0.5].map((side) => (axis === "x" ? { x: x + width / 2, y: y + side } : { x: x + side, y: y + width / 2 }))),
    }
}

/** Tudo o que a planta nomeia, na ordem da prévia. */
export function marksOf(plan: Plan): Mark[] {
    if (!isFree(plan)) {
        const boxed = (kind: Mark["kind"]) => (row: Box & { name: string; kind?: string }): Mark => ({ kind, detail: row.kind, name: row.name, at: { x: row.x + row.w / 2, y: row.y + row.h / 2 }, box: { x: row.x, y: row.y, w: row.w, h: row.h } })
        return [
            ...plan.rooms.map(boxed("room")),
            ...(plan.paths ?? []).map((row): Mark => ({ kind: "path", name: row.name, at: row.points[Math.floor(row.points.length / 2)]! })),
            ...(plan.solids ?? []).map(boxed("solid")),
            ...(plan.features ?? []).map(boxed("feature")),
            ...plan.openings.map((row): Mark => ({ kind: "access", detail: row.kind, name: "", at: row.axis === "x" ? { x: row.x + row.width / 2, y: row.y } : { x: row.x, y: row.y + row.width / 2 } })),
        ]
    }
    const shaped = (kind: Mark["kind"]) => (row: Outline & { name: string; kind?: string }): Mark => ({ kind, detail: row.kind, name: row.name, at: anchorOf(row), ...(row.shape === "rect" ? { box: { x: row.x, y: row.y, w: row.w, h: row.h } } : {}) })
    return [
        ...plan.floors.map(shaped("room")),
        ...plan.paths.map((row): Mark => ({ kind: "path", name: row.name, at: middleOf(row.points) })),
        ...plan.solids.map((row): Mark => ({ ...shaped("solid")(row), ...(row.kind === "building" && row.seeThrough !== undefined ? { roof: row.seeThrough } : {}) })),
        ...plan.features.map(shaped("feature")),
        ...plan.barriers.map((row): Mark => ({ ...shaped("barrier")(row), detail: row.blocks ? "blocks" : undefined })),
        ...plan.accesses.map((row): Mark => ({ kind: "access", detail: row.kind, name: row.name ?? "", at: { x: row.x, y: row.y } })),
    ]
}

/** Alvenaria é o que o desenho reforça com traço de parede; rocha e barreira mágica aparecem de outro jeito. */
export function masonryOf(plan: FreePlan, columns: number, rows: number) {
    const area = regions(plan, columns, rows),
        rock = plan.solids.filter((row) => row.kind === "rock").flatMap(ringsOf),
        natural = plan.floors.map((row) => !!row.natural),
        barriers = plan.barriers.filter((row) => row.blocks).flatMap(barrierLines)
    return (s: Segment) => {
        const p = at(s, 0.5),
            size = length(diff(s.b, s.a)) || 1,
            n = { x: ((s.a.y - s.b.y) / size) * 0.1, y: ((s.b.x - s.a.x) / size) * 0.1 }
        if (barriers.some((line) => projectPointToSegment(p, line).distance < 0.12)) return false
        const sides = [{ x: p.x + n.x, y: p.y + n.y }, { x: p.x - n.x, y: p.y - n.y }].map((q) => ({ q, walk: area.walkable(area.zone(q)) }))
        // Entre dois pisos sempre há uma parede de verdade.
        if (sides.every((side) => side.walk)) return true
        if (sides.some(({ q, walk }) => !walk && rock.some((ring) => inRing(ring, q)))) return false
        return area.open || !sides.some(({ q, walk }) => walk && natural[area.floorAt(q)])
    }
}
/** Traço de uma barreira, aberta ou fechada. */
export function barrierLines(row: FreePlan["barriers"][number]): Segment[] {
    if (row.shape === "line") return lineOf(row).slice(1).map((b, i) => ({ a: lineOf(row)[i]!, b }))
    return ringsOf(row).flatMap((ring) => ring.map((a, i) => ({ a, b: ring[(i + 1) % ring.length]! })))
}
/** Vãos sem folha, para a arte continuar o piso por eles. */
export const gapsOf = (plan: FreePlan, columns: number, rows: number): Segment[] =>
    contours(plan, columns, rows).portals.filter((row) => ["mouth", "passage"].includes(plan.accesses[row.access]!.kind))
export { pathRings, ringsOf }
