import { overlaps, restsOnWall, type spatialIndex } from "../barriers/collision"
import { rotate, worldToGrid, type Point } from "../maps/geometry"
import type { Dimensions, Grid } from "../maps/schema"
import { clusterPositions } from "../tokens/arrange"
import { snapTokenPosition } from "../tokens/geometry"
import type { Shape } from "../tokens/schema"
import type { Segment } from "../barriers/schema"
import type { Area } from "./schema"

/** Conferência das posições do encontro no mapa. Não decide nada: aponta, e o mestre resolve. Módulo puro. */
export type Walls = ReturnType<typeof spatialIndex> | null
export interface Piece {
    key: string
    name: string
    position: Point
    /** Lado, em casas. */
    size: number
    /** Medidas do token que já existe, na mesa ou na preparação; sem ele, um quadrado de `size`. */
    shape?: Pick<Shape, "size" | "rotation" | "circle">
    hero: boolean
    hidden: boolean
    lit: boolean
}
export const PROBLEMS = ["outside", "wall", "overlap"] as const
export const CAUTIONS = ["offgrid", "obstacle", "hazard", "blocked", "exposed", "lit"] as const
export type IssueKind = (typeof PROBLEMS)[number] | (typeof CAUTIONS)[number]
export interface Issue {
    kind: IssueKind
    key: string
    name: string
    /** Com quem se sobrepõe ou em que área está. */
    other?: string
}
export const isProblem = (issue: Issue) => (PROBLEMS as readonly string[]).includes(issue.kind)

/** Casas que o token ocupa em cada eixo da grade, com o tamanho e a rotação que ele tem. */
export function footprint({ size: { width, height }, rotation, circle }: Pick<Shape, "size" | "rotation" | "circle">, grid: Pick<Grid, "rotation">): Shape["size"] {
    const angle = ((rotation - grid.rotation) * Math.PI) / 180, c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle))
    const along = (a: number, b: number) => Math.round((circle ? Math.hypot(a, b) : a + b) * 1e6) / 1e6
    return { width: along(width * c, height * s), height: along(width * s, height * c) }
}
const measures = (piece: Pick<Piece, "size" | "shape">) => piece.shape?.size ?? { width: piece.size, height: piece.size }
export const extentOf = (piece: Pick<Piece, "size" | "shape">, grid: Pick<Grid, "rotation">) => (piece.shape ? footprint(piece.shape, grid) : measures(piece))

const EDGE = 1e-6
/** Canto a canto não é sobreposição: a folga absorve só o arredondamento. */
export const apart = (a: Piece, b: Piece, grid: Grid) => {
    const from = worldToGrid(grid, a.position), to = worldToGrid(grid, b.position), [one, two] = [extentOf(a, grid), extentOf(b, grid)]
    return Math.abs(from.x - to.x) >= (one.width + two.width) / 2 - 1e-3 || Math.abs(from.y - to.y) >= (one.height + two.height) / 2 - 1e-3
}
/** Cantos da área que o token ocupa, na rotação da grade. */
function corners(piece: Piece, grid: Grid) {
    const { width, height } = extentOf(piece, grid)
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => {
        const offset = rotate({ x: (x! * width * grid.size) / 2, y: (y! * height * grid.size) / 2 }, grid.rotation)
        return { x: piece.position.x + offset.x, y: piece.position.y + offset.y }
    })
}
/** Inteiro dentro da imagem, com a forma que ele tem. */
export const insideMap = (piece: Piece, { grid, width, height }: Dimensions & { grid: Grid }) => {
    const slack = EDGE * grid.size
    return corners(piece, grid).every((p) => p.x >= -slack && p.y >= -slack && p.x <= width + slack && p.y <= height + slack)
}
const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
const crosses = (a: Point, b: Point, wall: Segment) => {
    const d1 = cross(a, b, wall.a), d2 = cross(a, b, wall.b), d3 = cross(wall.a, wall.b, a), d4 = cross(wall.a, wall.b, b)
    return d1 * d2 <= 0 && d3 * d4 <= 0 && (d1 !== 0 || d2 !== 0)
}
export function clearLine(from: Point, to: Point, walls: Walls) {
    if (!walls) return true
    const bounds = { left: Math.min(from.x, to.x), right: Math.max(from.x, to.x), top: Math.min(from.y, to.y), bottom: Math.max(from.y, to.y) }
    return !overlaps(walls, bounds, (wall) => crosses(from, to, wall))
}
/** Alguma parte da criatura aparece de algum dos pontos: o centro ou o meio de um lado. */
function seen(piece: Piece, from: readonly Point[], grid: Grid, walls: Walls) {
    const { width, height } = extentOf(piece, grid), reach = grid.size * 0.45
    const targets = [[0, 0], [width * reach, 0], [-width * reach, 0], [0, height * reach], [0, -height * reach]].map(([x, y]) => ({ x: piece.position.x + x!, y: piece.position.y + y! }))
    return from.some((eye) => targets.some((target) => clearLine(eye, target, walls)))
}
export const centerOf = (area: Area): Point => ({ x: area.at.x + area.width / 2, y: area.at.y + area.height / 2 })
const inside = (area: Area, p: Point) => p.x > area.at.x && p.x < area.at.x + area.width && p.y > area.at.y && p.y < area.at.y + area.height

export function checkPlacement({ pieces, areas, map, walls }: { pieces: readonly Piece[]; areas: readonly Area[]; map: Dimensions & { grid: Grid }; walls: Walls }): Issue[] {
    const { grid } = map
    const issues: Issue[] = []
    // De onde o grupo olha: os personagens já posicionados ou, sem eles, a entrada marcada.
    const heroes = pieces.filter((piece) => piece.hero).map((piece) => piece.position)
    const eyes = heroes.length ? heroes : areas.filter((area) => area.kind === "party").map(centerOf)
    pieces.forEach((piece, i) => {
        const add = (kind: IssueKind, other?: string) => issues.push({ kind, key: piece.key, name: piece.name, ...(other ? { other } : {}) })
        if (!insideMap(piece, map)) add("outside")
        // A parede é conferida com a forma do próprio token, como no movimento, e não com a área que ele ocupa na grade.
        if (walls && restsOnWall({ ...(piece.shape ?? { rotation: grid.rotation, circle: true, size: measures(piece) }), position: piece.position }, grid.size, walls)) add("wall")
        // Uma vez por par, no segundo da lista.
        const other = pieces.slice(0, i).find((before) => !apart(before, piece, grid))
        if (other) add("overlap", other.name)
        if (grid.enabled && grid.snap) {
            const at = snapTokenPosition(grid, piece.position, measures(piece), false)
            if (Math.hypot(at.x - piece.position.x, at.y - piece.position.y) > grid.size * 0.05) add("offgrid")
        }
        for (const area of areas) if ((area.kind === "obstacle" || area.kind === "hazard") && inside(area, piece.position)) add(area.kind, area.name || undefined)
        if (piece.hero || !eyes.length) return
        const visible = seen(piece, eyes, grid, walls)
        if (piece.hidden && visible) add("exposed")
        if (!piece.hidden && !visible) add("blocked")
        if (piece.hidden && piece.lit) add("lit")
    })
    return issues
}

export interface Arrival {
    key: string
    size: number
    position: Point | null
}
/**
 * Onde cada um entra na mesa: no lugar marcado ou, sem ele, junto da entrada dele. É o lugar que a confirmação confere e o que se grava.
 * `entry`: a entrada do reforço.
 */
export function landings({ heroes, foes, map, party, entry }: { heroes: readonly Arrival[]; foes: readonly Arrival[]; map: Dimensions & { grid: Grid }; party: Area | undefined; entry: Point | null }): Map<string, Point> {
    const middle = { x: map.width / 2, y: map.height / 2 }
    const spots = new Map<string, Point>()
    const gather = (rows: readonly Arrival[], at: Point) => {
        const lost = rows.filter((row) => !row.position)
        spread(lost.map((row) => row.size), map, at).forEach((spot, i) => spots.set(lost[i]!.key, spot))
        for (const row of rows) if (row.position) spots.set(row.key, row.position)
    }
    // Sem entrada marcada, todos se reúnem num monte só: dois montes no mesmo ponto ficariam um sobre o outro.
    if (party && !entry) {
        gather(heroes, centerOf(party))
        gather(foes, middle)
    } else gather([...heroes, ...foes], entry ?? middle)
    return spots
}

/** Onde pôr quem ainda não tem lugar: juntos em volta do ponto, inteiros dentro do mapa. */
export function spread(sizes: readonly number[], map: Dimensions & { grid: Grid }, center: Point): Point[] {
    if (!sizes.length) return []
    return clusterPositions(sizes, map.grid, center).map((p, i) => {
        const half = (sizes[i]! * map.grid.size) / 2
        const fit = (value: number, max: number) => (max < half * 2 ? max / 2 : Math.min(max - half, Math.max(half, value)))
        return { x: fit(p.x, map.width), y: fit(p.y, map.height) }
    })
}
