import { gridToWorld, type Point } from "../maps/geometry"
import type { Grid, Dimensions } from "../maps/schema"
import { setWallKind } from "../barriers/geometry"
import { emptyGraph, type Graph, type Segment } from "../barriers/schema"
import { randomId } from "@/lib/random-id"
import { contours } from "./contours"
import { isOpen } from "./environment"
import { occupancy, OUTSIDE, separates } from "./open-plan"
import { isFree, type FreePlan, type Plan } from "./plan-v2"
import { PlanError } from "./problems"
import type { Layout } from "./schema"

export function frame(columns: number, rows: number, { width, height }: Dimensions) {
    const size = Math.floor(Math.min(width / columns, height / rows))
    if (!size) throw Error("Resolução insuficiente.")
    return {
        size,
        left: Math.floor((width - size * columns) / 2),
        top: Math.floor((height - size * rows) / 2),
        width: size * columns,
        height: size * rows,
    }
}
export function append(g: Graph, s: Segment, doors: [number, number][] = []) {
    const vertex = (p: Point) => {
        const found = g.vertices.find((v) => v.x === p.x && v.y === p.y)
        if (found) return found.id
        const id = randomId()
        g.vertices.push({ id, x: p.x, y: p.y, revision: 0 })
        return id
    }
    const wall = randomId()
    g.walls.push({ id: wall, a: vertex(s.a), b: vertex(s.b), revision: 0 })
    for (const [start, end] of doors)
        g.doors.push({ id: randomId(), wall, start, end, open: false, locked: false, secret: false, revision: 0 })
}
const fail = (): never => {
    throw Error("Confira salas, conexões e aberturas da planta.")
}
const edge = (axis: string, x: number, y: number) => axis + x + ":" + y
type Opening = Layout["openings"][number]
/** Porta de verdade no vão; passagem e entrada só deixam o vão livre. */
function hang(g: Graph, grid: Grid, { axis, x, y, width, kind }: Opening) {
    if (kind === "entry" || kind === "passage") return
    const dx = +(axis === "x")
    append(g, { a: gridToWorld(grid, { x, y }), b: gridToWorld(grid, { x: x + width * dx, y: y + width * (1 - dx) }) }, [[0, 1]])
    const door = g.doors.at(-1)!
    door.secret = kind === "secret"
    door.locked = kind === "locked"
}
/** Uma parede por trecho reto entre os mesmos dois lados, fora dos vãos já usados. */
function outline(g: Graph, edges: Map<string, number[]>, used: Set<string>, grid: Grid, columns: number, rows: number) {
    for (const axis of ["x", "y"]) {
        const dx = +(axis === "x"),
            dy = 1 - dx
        for (let y = 0; y <= rows; y++)
            for (let x = 0; x <= columns; x++) {
                const first = edge(axis, x, y)
                if (!edges.has(first) || used.has(first)) continue
                let n = 0
                while (true) {
                    const k = edge(axis, x + n * dx, y + n * dy)
                    if (used.has(k) || String(edges.get(k)) !== String(edges.get(first))) break
                    used.add(k)
                    n++
                }
                append(g, { a: gridToWorld(grid, { x, y }), b: gridToWorld(grid, { x: x + n * dx, y: y + n * dy }) })
            }
    }
}
/** Terreno contínuo: só o contorno das construções acessíveis e dos sólidos vira parede; a borda do mapa, nunca. */
function compileOpen(plan: Layout, grid: Grid, columns: number, rows: number) {
    const g = emptyGraph(),
        cell = occupancy(plan, columns, rows) ?? fail(),
        edges = new Map<string, number[]>(),
        used = new Set<string>()
    const sides = (axis: string, x: number, y: number) => [cell(x, y), axis === "x" ? cell(x, y - 1) : cell(x - 1, y)]
    for (let y = 0; y <= rows; y++)
        for (let x = 0; x <= columns; x++)
            for (const axis of ["x", "y"]) {
                const pair = sides(axis, x, y)
                if (separates(pair[0], pair[1])) edges.set(edge(axis, x, y), pair)
            }
    for (const opening of plan.openings) {
        const { axis, x, y, width } = opening,
            dx = +(axis === "x"),
            pair = sides(axis, x, y)
        // Porta na borda do mapa: ali não há parede para abrir.
        if (pair.includes(OUTSIDE) && pair.some((v) => v >= 0)) continue
        if (!edges.has(edge(axis, x, y)) || !pair.some((v) => v >= 0) || pair.some((v) => v < -1)) fail()
        for (let i = 0; i < width; i++) {
            const key = edge(axis, x + i * dx, y + i * (1 - dx))
            if (used.has(key) || String(edges.get(key)) !== String(pair)) fail()
            used.add(key)
        }
        hang(g, grid, opening)
    }
    outline(g, edges, used, grid, columns, rows)
    return g
}
/** Contornos livres (DND-158): cada trecho vira parede, e cada acesso com folha vira porta inteira no vão. */
function compileFree(plan: FreePlan, grid: Grid, columns: number, rows: number) {
    const { walls, problems } = contours(plan, columns, rows)
    if (problems.length) throw new PlanError(problems)
    const g = emptyGraph()
    for (const { a, b, door, void: edge, roof } of walls) {
        append(g, { a: gridToWorld(grid, a), b: gridToWorld(grid, b) }, door ? [[0, 1]] : [])
        if (door) Object.assign(g.doors.at(-1)!, door)
        setWallKind(g.walls.at(-1)!, edge ? "edge" : roof ? "clear" : "solid")
    }
    return g
}
export function compilePlan(plan: Plan, grid: Grid, columns: number, rows: number) {
    if (isFree(plan)) return compileFree(plan, grid, columns, rows)
    if (isOpen(plan.environment)) return compileOpen(plan, grid, columns, rows)
    const g = emptyGraph(),
        floor = new Map<number, number>(),
        edges = new Map<string, number[]>()
    const cell = (x: number, y: number) => floor.get(y * 256 + x)
    plan.rooms.forEach(({ x, y, w, h }, i) => {
        if (x + w > columns || y + h > rows) fail()
        for (let j = y; j < y + h; j++)
            for (let k = x; k < x + w; k++) {
                if (cell(k, j) !== undefined) fail()
                floor.set(j * 256 + k, i)
            }
    })
    for (let y = 0; y <= rows; y++)
        for (let x = 0; x <= columns; x++) {
            for (const axis of ["x", "y"]) {
                const a = cell(x, y),
                    b = axis === "x" ? cell(x, y - 1) : cell(x - 1, y)
                if (a !== b) edges.set(edge(axis, x, y), [a ?? -1, b ?? -1])
            }
        }
    const links = new Map<number, Set<number>>(),
        used = new Set<string>()
    for (const opening of plan.openings) {
        const { axis, x, y, width, kind } = opening,
            pair = edges.get(edge(axis, x, y))
        if (!pair || pair.includes(-1) !== (kind === "entry")) return fail()
        const dx = +(axis === "x"),
            dy = 1 - dx
        for (let i = 0; i < width; i++) {
            const key = edge(axis, x + i * dx, y + i * dy)
            if (used.has(key) || String(edges.get(key)) !== String(pair)) fail()
            used.add(key)
        }
        for (const v of pair) links.set(v, new Set([...(links.get(v) ?? []), ...pair]))
        hang(g, grid, opening)
    }
    // Não atravesse o exterior para ligar alas internas desconectadas.
    const seen = new Set([0])
    for (const n of seen) for (const v of links.get(n) ?? []) if (v !== -1) seen.add(v)
    if (!links.has(-1) || seen.size !== plan.rooms.length) fail()
    outline(g, edges, used, grid, columns, rows)
    return g
}
