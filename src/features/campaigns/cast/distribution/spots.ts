import { restsOnWall } from "../../barriers/collision"
import { isFree, type Plan } from "../../battlemaps/plan-v2"
import { surfaceOf } from "../../battlemaps/terrain"
import { apart, clearLine, insideMap, type Piece, type Walls } from "../../encounters/placement"
import type { Area } from "../../encounters/schema"
import { gridToWorld, worldToGrid, type Point } from "../../maps/geometry"
import type { Dimensions, Grid } from "../../maps/schema"
import { DISTRIBUTION_LIMITS as L } from "./constants"

/** Em que casas alguém cabe num mapa. Não inventa nada: só usa paredes, planta e áreas que existem. Módulo puro. */

export interface Terrain extends Dimensions {
    grid: Grid
    /** Paredes inteiras, com os vãos das portas fechados: ninguém é posto em cima de uma porta. */
    solid: Walls
    /** As mesmas paredes com todas as portas abertas: por onde dá para chegar. */
    passable: Walls
    /** Planta salva do battlemap, na grade em que foi feita. */
    plan: { layout: Plan; grid: Grid; columns: number; rows: number } | null
    areas: readonly Area[]
}
export type Body = Pick<Piece, "position" | "size" | "shape">

interface Cell {
    x: number
    y: number
    center: Point
    /** Dá para ficar de pé aqui. */
    floor: boolean
    /** Só por pedido: água, perigo ou entrada do grupo. */
    avoid: boolean
    /** Trechos ligados com as portas abertas e, em `room`, com elas fechadas. */
    zone: number
    room: number
}
export interface Survey {
    /** Parte do mapa com planta conhecida: as salas têm nome. */
    planned: boolean
    fits: (body: Body, others: readonly Body[]) => boolean
    /**
     * Casa livre mais próxima. Com `near`, só na mesma sala e a até `L.nudge` casas; sem ele, só onde a entrada alcança e fora do que é
     * melhor evitar.
     */
    nearest: (at: Point, size: number, others: readonly Body[], near?: boolean, shape?: Body["shape"]) => Point | null
    middle: Point
    /** Distância entre dois pontos, em casas. */
    gap: (a: Point, b: Point) => number
    /** O mapa em texto, uma letra por casa: `#` não dá para ficar, `~` é melhor evitar, `.` livre e um espaço fora da imagem. */
    drawing: () => string[]
    /** Paredes entre duas casas livres, que o desenho não mostra. As portas ficam de fora. */
    barriers: () => string[]
    /** Coluna e linha do desenho, a partir de 1. */
    cellOf: (p: Point) => { column: number; row: number }
    /** Centro da casa do desenho; nulo, fora da imagem. */
    pointAt: (column: number, row: number) => Point | null
}

const covers = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }, p: Point) => p.x > x && p.x < x + w && p.y > y && p.y < y + h
const inside = ({ at, width, height }: Area, p: Point) => covers({ x: at.x, y: at.y, w: width, h: height }, p)
const piece = (body: Body): Piece => ({ key: "", name: "", hero: false, hidden: false, lit: false, ...body })

/** Nulo: a grade tem casas demais para conferir. */
export function surveyTerrain({ grid, width, height, solid, passable, plan, areas }: Terrain): Survey | null {
    const corners = [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: 0, y: height }, { x: width, y: height }].map((p) => worldToGrid(grid, p))
    const [left, top] = [Math.floor(Math.min(...corners.map((p) => p.x))), Math.floor(Math.min(...corners.map((p) => p.y)))]
    const [right, bottom] = [Math.ceil(Math.max(...corners.map((p) => p.x))), Math.ceil(Math.max(...corners.map((p) => p.y)))]
    if ((right - left) * (bottom - top) > L.cells) return null

    const surface = plan && surfaceOf(plan.layout, plan.columns, plan.rows)
    const free = !!plan && isFree(plan.layout)
    /** Pontos em volta do centro, para ver se um token de `size` casas passa da borda do piso. */
    const around = (center: Point, reach: number) => Array.from({ length: 8 }, (_, i) => ({ x: center.x + reach * Math.cos((i * Math.PI) / 4), y: center.y + reach * Math.sin((i * Math.PI) / 4) }))
    const cells = new Map<string, Cell>()
    const id = (x: number, y: number) => `${x}:${y}`
    const within = (p: Point) => p.x >= 0 && p.y >= 0 && p.x <= width && p.y <= height
    for (let y = top; y < bottom; y++)
        for (let x = left; x < right; x++) {
            const center = gridToWorld(grid, { x: x + 0.5, y: y + 0.5 })
            if (!within(center)) continue
            const drawn = plan && worldToGrid(plan.grid, center)
            const over = surface && drawn ? surface.features(drawn) : []
            const edge = free && drawn ? around(drawn, 0.4).some((p) => surface!.features(p).includes("chasm")) : false
            const marked = areas.filter((area) => inside(area, center)).map((area) => area.kind)
            cells.set(id(x, y), {
                x,
                y,
                center,
                floor: (!surface || !drawn || surface.stands(drawn)) && !edge && !over.includes("object") && !marked.includes("obstacle"),
                avoid: over.includes("water") || marked.includes("hazard") || marked.includes("party"),
                zone: -1,
                room: -1,
            })
        }

    // Num túnel diagonal, a casa seguinte encosta só pela quina.
    const steps = [[1, 0], [-1, 0], [0, 1], [0, -1], ...(free ? [[1, 1], [1, -1], [-1, 1], [-1, -1]] : [])] as [number, number][]
    const spreadOver = (walls: Walls, label: "zone" | "room") => {
        const sizes: number[] = []
        for (const start of cells.values()) {
            if (!start.floor || start[label] >= 0) continue
            const mark = sizes.length, queue = [start]
            start[label] = mark
            for (const cell of queue)
                for (const [dx, dy] of steps) {
                    const next = cells.get(id(cell.x + dx, cell.y + dy))
                    if (!next?.floor || next[label] >= 0 || !clearLine(cell.center, next.center, walls)) continue
                    next[label] = mark
                    queue.push(next)
                }
            sizes.push(queue.length)
        }
        return sizes
    }
    const zones = spreadOver(passable, "zone")
    spreadOver(solid, "room")
    const cellAt = (p: Point) => {
        const q = worldToGrid(grid, p)
        return cells.get(id(Math.floor(q.x + 1e-9), Math.floor(q.y + 1e-9)))
    }
    // Por onde o grupo entra: a área marcada ou as entradas da planta. Sem nenhuma, vale o maior trecho ligado.
    const doors = areas.filter((area) => area.kind === "party").map((area) => ({ x: area.at.x + area.width / 2, y: area.at.y + area.height / 2 }))
    if (plan && !doors.length) doors.push(...surface!.arrivals.map((p) => gridToWorld(plan.grid, p)))
    const reached = new Set(doors.flatMap((p) => cellAt(p)?.zone ?? []).filter((zone) => zone >= 0))
    if (!reached.size && zones.length) reached.add(zones.indexOf(Math.max(...zones)))

    /** As casas que o token cobre, com o centro dele; nulo se alguma não serve. */
    const block = (corner: Point, side: number): Cell[] | null => {
        const out: Cell[] = []
        for (let y = 0; y < side; y++)
            for (let x = 0; x < side; x++) {
                const cell = cells.get(id(corner.x + x, corner.y + y))
                if (!cell?.floor || (out[0] && cell.room !== out[0].room)) return null
                out.push(cell)
            }
        return out
    }
    const sideOf = (size: number) => Math.max(1, Math.ceil(size - 1e-9))
    const cornerOf = (p: Point, side: number) => {
        const q = worldToGrid(grid, p)
        return { x: Math.round(q.x - side / 2), y: Math.round(q.y - side / 2) }
    }
    /** Nos contornos livres a casa inteira pode não ser piso: o token não passa da borda dele. */
    const grounded = ({ position, size }: Body) => !free || around(worldToGrid(plan.grid, position), size * 0.42).every((p) => surface!.stands(p))
    const clear = (body: Body, others: readonly Body[]) =>
        grounded(body) &&
        insideMap(piece(body), { grid, width, height }) &&
        !(solid && restsOnWall({ ...(body.shape ?? { rotation: grid.rotation, circle: true, size: { width: body.size, height: body.size } }), position: body.position }, grid.size, solid)) &&
        others.every((other) => apart(piece(other), piece(body), grid))
    const fits = (body: Body, others: readonly Body[]) => {
        const side = sideOf(body.size)
        return !!block(cornerOf(body.position, side), side) && clear(body, others)
    }
    const nearest: Survey["nearest"] = (p, size, others, near = false, shape) => {
        const side = sideOf(size), from = worldToGrid(grid, p), home = near ? cellAt(p)?.room : undefined
        const options: { corner: Point; far: number }[] = []
        for (const { x, y, floor } of cells.values()) {
            if (!floor) continue
            const [dx, dy] = [x + side / 2 - from.x, y + side / 2 - from.y]
            if (near && Math.max(Math.abs(dx), Math.abs(dy)) > L.nudge + 0.5) continue
            options.push({ corner: { x, y }, far: Math.hypot(dx, dy) })
        }
        options.sort((a, b) => a.far - b.far || a.corner.y - b.corner.y || a.corner.x - b.corner.x)
        for (const { corner } of options) {
            const under = block(corner, side)
            if (!under) continue
            // Um pedido sobre a parede não tem sala: vale a mais próxima.
            if (near ? home !== undefined && home >= 0 && under[0]!.room !== home : under.some((cell) => cell.avoid || !reached.has(cell.zone))) continue
            const position = gridToWorld(grid, { x: corner.x + side / 2, y: corner.y + side / 2 })
            if (clear({ position, size, shape }, others)) return position
        }
        return null
    }
    /** Trechos seguidos da mesma parede viram uma linha só. */
    const listBarriers = () => {
        const walls: string[] = []
        const scan = (lines: number, steps: number, pair: (line: number, step: number) => [Cell | undefined, Cell | undefined], text: (line: number, from: number, to: number) => string) => {
            for (let line = 0; line < lines; line++) {
                let from = -1
                for (let step = 0; step <= steps; step++) {
                    const [a, b] = step < steps ? pair(line, step) : []
                    const shut = !!a?.floor && !!b?.floor && !clearLine(a.center, b.center, passable)
                    if (shut && from < 0) from = step
                    if (shut || from < 0) continue
                    walls.push(text(line + 1, from + 1, step))
                    from = -1
                }
            }
        }
        const span = (one: string, many: string, from: number, to: number) => (from === to ? `${one} ${from}` : `${many} ${from} a ${to}`)
        scan(right - left - 1, bottom - top, (x, y) => [cells.get(id(left + x, top + y)), cells.get(id(left + x + 1, top + y))], (x, from, to) => `Parede entre as colunas ${x} e ${x + 1}, ${span("linha", "linhas", from, to)}`)
        scan(bottom - top - 1, right - left, (y, x) => [cells.get(id(left + x, top + y)), cells.get(id(left + x, top + y + 1))], (y, from, to) => `Parede entre as linhas ${y} e ${y + 1}, ${span("coluna", "colunas", from, to)}`)
        return walls
    }
    let barriers: string[] | undefined
    return {
        planned: !!surface,
        barriers: () => (barriers ??= listBarriers()),
        fits,
        nearest,
        middle: { x: width / 2, y: height / 2 },
        gap: (a, b) => {
            const [p, q] = [worldToGrid(grid, a), worldToGrid(grid, b)]
            return Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y))
        },
        drawing: () =>
            Array.from({ length: bottom - top }, (_, y) =>
                Array.from({ length: right - left }, (_, x) => {
                    const cell = cells.get(id(left + x, top + y))
                    // A casa cortada pela borda não comporta ninguém inteiro.
                    return !cell ? " " : !cell.floor || !(free ? clear({ position: cell.center, size: 1 }, []) : insideMap(piece({ position: cell.center, size: 1 }), { grid, width, height })) ? "#" : cell.avoid ? "~" : "."
                }).join(""),
            ),
        cellOf: (p) => {
            const q = worldToGrid(grid, p)
            return { column: Math.floor(q.x + 1e-9) - left + 1, row: Math.floor(q.y + 1e-9) - top + 1 }
        },
        pointAt: (column, row) => cells.get(id(left + column - 1, top + row - 1))?.center ?? null,
    }
}
