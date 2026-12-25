import type { Point } from "../maps/geometry"
import type { Segment } from "../barriers/schema"
import { at, diff, length, projectPointToSegment } from "../barriers/geometry"
import { isOpen } from "./environment"
import type { Access, FreePlan, Outline } from "./plan-v2"
import type { Problem } from "./problems"

/**
 * Dos contornos da planta às paredes (DND-158), tudo em células. As bordas de todas as formas são divididas nos cruzamentos e só
 * ficam os trechos que separam lados diferentes: isso resolve união, concavidade, pilares e ilhas do mesmo jeito.
 */

/**
 * O que há num ponto: índice do ambiente (≥ 0) ou um destes. `GROUND` é terreno em lugar aberto e rocha em lugar fechado. `ROOF` é uma
 * construção vista pelo telhado: ninguém entra, mas do terreno se vê por cima (DND-162).
 */
export const GROUND = -1,
    BLOCK = -2,
    EDGE = -3,
    ROOF = -4
/** Chegadas no meio do piso, sem vão em parede. */
export const INNER: readonly Access["kind"][] = ["stairs", "hatch", "arrival"]
type Ring = Point[]
type Area = { rings: Ring[]; left: number; right: number; top: number; bottom: number }

/**
 * Folga em que dois pontos são o mesmo. Bordas quase coincidentes podem não se resolver na primeira: a divisão é refeita com uma
 * folga menor até as linhas ficarem limpas.
 */
const WELDS = [0.02, 0.005, 0.001, 0.0002]
/** Quanto a parede pode se afastar da curva pedida; cresce só quando os trechos passam do teto. */
const TOLERANCES = [0.05, 0.1, 0.16]
export const MAX_SEGMENTS = 1200
const SHARP = Math.cos((50 * Math.PI) / 180)

/** Corta os cantos duas vezes: suaviza sem nunca sair da forma pedida. */
function smooth(points: Ring, closed: boolean): Ring {
    let rows = points
    for (let pass = 0; pass < 2; pass++) {
        const next: Ring = closed ? [] : [rows[0]!]
        for (let i = 0; i < rows.length - +!closed; i++) {
            const s = { a: rows[i]!, b: rows[(i + 1) % rows.length]! }
            next.push(at(s, 0.25), at(s, 0.75))
        }
        if (!closed) next.push(rows.at(-1)!)
        rows = next
    }
    return rows
}
function ellipse({ x, y, rx, ry }: { x: number; y: number; rx: number; ry: number }): Ring {
    const n = Math.min(64, Math.max(12, 4 * Math.ceil(Math.PI / (2 * Math.acos(Math.max(0.5, 1 - 0.03 / Math.max(rx, ry)))) / 2)))
    return Array.from({ length: n }, (_, i) => ({ x: x + rx * Math.cos((2 * Math.PI * i) / n), y: y + ry * Math.sin((2 * Math.PI * i) / n) }))
}
/**
 * Uma faixa por trecho, com a mesma linha de encontro nas curvas. Numa dobra fechada, em que essa linha torceria a faixa, cada trecho
 * termina reto e uma cunha, com os mesmos vértices, faz a quina de fora.
 */
function ribbon(points: Ring, width: number): Ring[] {
    const half = width / 2,
        normals = points.slice(1).map((p, i) => {
            const v = diff(p, points[i]!),
                size = length(v) || 1
            return { x: -v.y / size, y: v.x / size }
        }),
        dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y
    const folds = new Set<number>()
    for (let i = 1; i < normals.length; i++) if (dot(normals[i - 1]!, normals[i]!) < 0.5) folds.add(i)
    const corner = (i: number, k: number, sign: number) => {
        const own = normals[i]!,
            other = k === i ? normals[i - 1] : normals[i + 1]
        // A linha de encontro divide o ângulo ao meio e mantém a largura nos dois trechos.
        const n = other && !folds.has(k) ? { x: own.x + other.x, y: own.y + other.y } : own,
            reach = (half * sign) / dot(n, own)
        return { x: points[k]!.x + n.x * reach, y: points[k]!.y + n.y * reach }
    }
    const band = (i: number) => [corner(i, i, 1), corner(i, i + 1, 1), corner(i, i + 1, -1), corner(i, i, -1)]
    for (let again = true; again; ) {
        again = false
        normals.forEach((_, i) => {
            if (!selfCrossing(band(i))) return
            for (const k of [i, i + 1]) if (k > 0 && k < points.length - 1 && !folds.has(k)) again = !!folds.add(k)
        })
    }
    const wedges = [...folds].map((k) => {
        const [a, b] = [normals[k - 1]!, normals[k]!],
            sign = a.x * b.y - a.y * b.x > 0 ? -half : half,
            sum = { x: a.x + b.x, y: a.y + b.y },
            size = length(sum),
            p = points[k]!,
            to = (n: Point, d: number) => ({ x: p.x + n.x * d, y: p.y + n.y * d })
        return [p, to(a, sign), ...(size > 1e-6 ? [to(sum, sign / size)] : []), to(b, sign)]
    })
    return [...normals.map((_, i) => band(i)), ...wedges]
}
/** Linha que o desenho de uma barreira aberta segue. */
export const lineOf = (row: Extract<Outline, { points: Point[] }>, closed = false) => (row.curve ? smooth(row.points, closed) : row.points)
/** Contornos fechados que, juntos, cobrem a forma. */
export function ringsOf(row: Outline): Ring[] {
    if (row.shape === "polygon") return [lineOf(row, true)]
    if (row.shape === "ellipse") return [ellipse(row)]
    if (row.shape === "tunnel") return ribbon(lineOf(row), row.width)
    if (row.shape === "rect") return [[{ x: row.x, y: row.y }, { x: row.x + row.w, y: row.y }, { x: row.x + row.w, y: row.y + row.h }, { x: row.x, y: row.y + row.h }]]
    return []
}
export const pathRings = (path: FreePlan["paths"][number]) => ribbon(path.points, path.width)

const areaOf = (rings: Ring[]): Area => {
    const points = rings.flat(),
        xs = points.map((p) => p.x),
        ys = points.map((p) => p.y)
    return { rings, left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) }
}
function inRing(ring: Ring, { x, y }: Point) {
    let odd = false
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[i]!,
            b = ring[j]!
        if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) odd = !odd
    }
    return odd
}
const covers = (area: Area, p: Point) => p.x >= area.left && p.x <= area.right && p.y >= area.top && p.y <= area.bottom && area.rings.some((ring) => inRing(ring, p))

/** Consulta de região da planta, a mesma para paredes, circulação, arte e elenco. */
export function regions(plan: FreePlan, columns: number, rows: number) {
    const groups = new Map<string, number>()
    const floors = plan.floors.map((row, i) => {
        const key = row.group?.toLowerCase() ?? (row.natural ? "\0natural" : `\0${i}`)
        if (!groups.has(key)) groups.set(key, groups.size)
        return { area: areaOf(ringsOf(row)), group: groups.get(key)!, index: i }
    })
    const solids = plan.solids.map((row) => ({ area: areaOf(ringsOf(row)), building: row.kind === "building", roof: row.kind === "building" && !!row.seeThrough }))
    const blocks = solids.filter((row) => !row.building).map((row) => row.area),
        buildings = solids.filter((row) => row.building && !row.roof).map((row) => row.area),
        roofs = solids.filter((row) => row.roof).map((row) => row.area)
    const paths = plan.paths.map((row) => areaOf(pathRings(row)))
    const chasms = plan.features.filter((row) => row.kind === "chasm").map((row) => areaOf(ringsOf(row)))
    const open = isOpen(plan.environment)
    const hit = (list: Area[], p: Point) => list.some((area) => covers(area, p))
    // A porta entre dois ambientes que quase se encostam leva um piso curto junto, atrás dos declarados.
    const declared = floors.length,
        sills = open ? [] : plan.accesses.flatMap((access) => sill(access, floors, columns, rows))
    floors.push(...sills)
    /** Pilar e rocha tiram piso; uma construção fechada não apaga o ambiente em que se entra. Um caminho sempre abre passagem. */
    const zone = (p: Point) => {
        if (p.x <= 0 || p.y <= 0 || p.x >= columns || p.y >= rows) return EDGE
        if (hit(blocks, p) && !hit(paths, p)) return BLOCK
        const floor = floors.find((row) => covers(row.area, p))
        if (floor) return floor.group
        const cover = hit(buildings, p) ? BLOCK : hit(roofs, p) ? ROOF : GROUND
        return cover !== GROUND && hit(paths, p) ? GROUND : cover
    }
    return {
        zone,
        walkable: (value: number) => value >= 0 || (open && value === GROUND),
        /** Primeiro piso declarado que cobre o ponto, ou −1. */
        floorAt: (p: Point) => floors.find((row) => covers(row.area, p))?.index ?? -1,
        /** Vazio onde não se anda. Um caminho por cima é ponte. */
        chasm: (p: Point) => hit(chasms, p) && !hit(paths, p),
        rings: [...floors.map((row) => row.area), ...solids.map((row) => row.area), ...chasms, ...(solids.length || chasms.length ? paths : [])].flatMap((area) => area.rings),
        floors: floors.slice(0, declared),
        sills: sills.flatMap((row) => row.area.rings),
        open,
    }
}
type Floor = { area: Area; group: number; index: number }
/** Distância máxima entre um acesso e o contorno em que ele se abre. */
const REACH = 1
/** Fresta máxima, de cada lado do acesso, entre dois ambientes que a porta liga. */
const GAP = 0.5
function sill(access: Access, floors: Floor[], columns: number, rows: number): Floor[] {
    if (INNER.includes(access.kind)) return []
    const joined = access.kind === "mouth" ? [] : between(access, floors)
    return joined.length ? joined : threshold(access, floors, columns, rows)
}
/** Uma saída que para rente à borda do mapa, por uma curva ou um túnel enviesado, chega até ela em toda a largura do vão. */
function threshold({ x, y, width }: Access, floors: Floor[], columns: number, rows: number): Floor[] {
    const half = Math.max(1, width) / 2
    const [side] = [
        { distance: x, size: rows, along: y, at: (t: number, d: number) => ({ x: d, y: t }) },
        { distance: columns - x, size: rows, along: y, at: (t: number, d: number) => ({ x: columns - d, y: t }) },
        { distance: y, size: columns, along: x, at: (t: number, d: number) => ({ x: t, y: d }) },
        { distance: rows - y, size: columns, along: x, at: (t: number, d: number) => ({ x: t, y: rows - d }) },
    ].sort((a, b) => a.distance - b.distance)
    if (!side || side.distance > REACH || side.size < 2 * half) return []
    const middle = Math.min(side.size - half, Math.max(half, side.along))
    for (const floor of floors) {
        const reach = [0, -1, -0.5, 0.5, 1].map((t) => {
            for (let d = 0.01; d <= REACH + 0.01; d += 0.02) if (covers(floor.area, side.at(middle + t * half * 0.98, d))) return d
            return Infinity
        })
        if (reach[0] === Infinity) continue
        const depth = Math.max(...reach.filter(Number.isFinite))
        if (depth < 0.05 && !reach.includes(Infinity)) return []
        const [from, to, end] = [middle - half, middle + half, depth + 0.05]
        return [{ ...floor, area: areaOf([[side.at(from, 0), side.at(to, 0), side.at(to, end), side.at(from, end)]]) }]
    }
    return []
}
function between({ kind, x, y, width }: Access, floors: Floor[]): Floor[] {
    const near = floors
        .flatMap((floor) => {
            let best = { distance: Infinity, point: { x, y }, along: { x: 1, y: 0 } }
            for (const ring of floor.area.rings)
                ring.forEach((a, i) => {
                    const b = ring[(i + 1) % ring.length]!,
                        size = length(diff(b, a)),
                        q = projectPointToSegment({ x, y }, { a, b })
                    if (size > 1e-6 && q.distance < best.distance) best = { distance: q.distance, point: q.point, along: { x: (b.x - a.x) / size, y: (b.y - a.y) / size } }
                })
            return best.distance <= 2 * GAP ? [{ floor, ...best }] : []
        })
        .sort((a, b) => a.distance - b.distance)
    const half = Math.max(1, width) / 2 + 0.05,
        across = [-1, -0.5, 0, 0.5, 1].map((t) => t * half)
    for (const one of near)
        for (const two of near) {
            if (one === two || (one.floor.group === two.floor.group && kind !== "passage")) continue
            const { point, along } = one
            for (const n of [{ x: -along.y, y: along.x }, { x: along.y, y: -along.x }]) {
                const at = (t: number, d: number) => ({ x: point.x + along.x * t + n.x * d, y: point.y + along.y * t + n.y * d })
                /** Quanto falta para o ambiente cobrir toda a largura, naquele sentido. */
                const reach = (area: Area, sign: number) =>
                    Math.max(
                        ...across.map((t) => {
                            for (let d = 0.01; d <= GAP + 0.01; d += 0.02) if (covers(area, at(t, d * sign))) return d
                            return Infinity
                        }),
                    )
                const back = reach(one.floor.area, -1),
                    ahead = reach(two.floor.area, 1)
                if (back === Infinity || ahead === Infinity || back + ahead < 0.05) continue
                const [from, to] = [-back - 0.05, ahead + 0.05]
                return [{ ...one.floor, area: areaOf([[at(-half, from), at(half, from), at(half, to), at(-half, to)]]) }]
            }
        }
    return []
}
export type Regions = ReturnType<typeof regions>

/** `void`: beirada de um abismo. `roof`: contorno de um telhado visto do terreno. As duas impedem a passagem sem tapar a visão. */
export type Wall = Segment & { door?: { locked: boolean; secret: boolean }; barrier?: number; void?: boolean; roof?: boolean }
/** Vão aberto na parede por um acesso; `outer` quando leva para fora de um lugar fechado. */
export type Portal = Segment & { access: number; outer: boolean }
/** `pinned`: outra linha encosta no ponto de partida, que por isso não pode sair. */
type Chain = { points: Point[]; closed: boolean; pinned?: boolean; sides: [number, number]; barrier?: number; void?: boolean; roof?: boolean }

const cross = (a: Point, b: Point, p: Point) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
const crosses = (s: Segment, t: Segment) => cross(s.a, s.b, t.a) * cross(s.a, s.b, t.b) < -1e-9 && cross(t.a, t.b, s.a) * cross(t.a, t.b, s.b) < -1e-9
/** Como `crosses`, mas encostar na ponta também conta: um passo não escapa pela quina. */
function blocked(s: Segment, t: Segment) {
    const [a, b, c, d] = [cross(s.a, s.b, t.a), cross(s.a, s.b, t.b), cross(t.a, t.b, s.a), cross(t.a, t.b, s.b)]
    return a * b <= 1e-12 && c * d <= 1e-12 && Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d)) > 1e-9
}
export function selfCrossing(points: Ring) {
    const sides = points.map((a, i) => ({ a, b: points[(i + 1) % points.length]! }))
    return sides.some((s, i) => sides.some((t, j) => j > i + 1 && !(i === 0 && j === sides.length - 1) && crosses(s, t)))
}

type Edge = { a: number; b: number; sides: [number, number]; barrier?: number; void?: boolean; roof?: boolean }
/** Divide tudo nos cruzamentos e devolve só os trechos que são parede, barreira ou beirada de abismo. */
function arrange(area: Regions, lines: (Segment & { barrier?: number })[], columns: number, rows: number, WELD: number) {
    // Distância da borda em que cada lado é consultado.
    const SIDE = WELD * 1.5
    const points: Point[] = [],
        buckets = new Map<string, number[]>()
    // Rente à borda do mapa é a própria borda: nenhum vértice fica do lado de fora.
    const snap = (value: number, limit: number) => (Math.abs(value) <= WELD ? 0 : Math.abs(value - limit) <= WELD ? limit : value)
    const weld = (at: Point) => {
        const p = { x: snap(at.x, columns), y: snap(at.y, rows) },
            x = Math.floor(p.x / WELD),
            y = Math.floor(p.y / WELD)
        for (let i = -1; i <= 1; i++)
            for (let j = -1; j <= 1; j++) for (const id of buckets.get(`${x + i}:${y + j}`) ?? []) if (length(diff(points[id]!, p)) <= WELD) return id
        points.push(p)
        buckets.set(`${x}:${y}`, [...(buckets.get(`${x}:${y}`) ?? []), points.length - 1])
        return points.length - 1
    }
    const corners = [{ x: 0, y: 0 }, { x: columns, y: 0 }, { x: columns, y: rows }, { x: 0, y: rows }]
    const border = corners.map((a, i) => ({ a, b: corners[(i + 1) % 4]! }))
    const rows_ = [...border, ...area.rings.flatMap((ring) => ring.map((a, i) => ({ a, b: ring[(i + 1) % ring.length]! }))), ...lines]
        .map((row) => ({ ...row, from: weld(row.a), to: weld(row.b), barrier: "barrier" in row ? (row.barrier as number | undefined) : undefined }))
        .filter((row) => row.from !== row.to)
        .map((row) => {
            const a = points[row.from]!,
                b = points[row.to]!
            return { a, b, from: row.from, to: row.to, barrier: row.barrier, cuts: [row.from, row.to], left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y) }
        })
        .sort((s, t) => s.left - t.left)
    for (let i = 0; i < rows_.length; i++) {
        const s = rows_[i]!
        for (let j = i + 1; j < rows_.length; j++) {
            const t = rows_[j]!
            if (t.left > s.right + WELD) break
            if (t.top > s.bottom + WELD || t.bottom < s.top - WELD) continue
            let touched = false
            for (const [one, other] of [[s, t], [t, s]] as const)
                for (const id of [one.from, one.to]) {
                    if (id === other.from || id === other.to) touched = true
                    else if (projectPointToSegment(points[id]!, other).distance <= WELD) {
                        other.cuts.push(id)
                        touched = true
                    }
                }
            if (touched && !crosses(s, t)) continue
            const d1 = cross(t.a, t.b, s.a),
                d2 = cross(t.a, t.b, s.b)
            if (!crosses(s, t)) continue
            const id = weld(at(s, d1 / (d1 - d2)))
            s.cuts.push(id)
            t.cuts.push(id)
        }
    }
    const edges = new Map<string, Edge>()
    for (const row of rows_) {
        const v = diff(row.b, row.a),
            order = [...new Set(row.cuts)].sort((i, j) => (points[i]!.x - points[j]!.x) * v.x + (points[i]!.y - points[j]!.y) * v.y)
        for (let i = 1; i < order.length; i++) {
            const a = order[i - 1]!,
                b = order[i]!,
                key = a < b ? `${a}:${b}` : `${b}:${a}`,
                known = edges.get(key)
            // Uma barreira declarada por cima do contorno de um telhado continua tapando a visão.
            if (known?.roof && row.barrier !== undefined) delete known.roof
            if (known && !(known.void && row.barrier !== undefined)) continue
            const s = { a: points[a]!, b: points[b]! },
                size = length(diff(s.b, s.a)),
                mid = at(s, 0.5),
                n = { x: (-(s.b.y - s.a.y) / size) * SIDE, y: ((s.b.x - s.a.x) / size) * SIDE }
            // O que passa da borda do mapa não existe na mesa; a própria borda fecha o contorno.
            if (mid.x < -1e-9 || mid.y < -1e-9 || mid.x > columns + 1e-9 || mid.y > rows + 1e-9) continue
            const [one, two] = [{ x: mid.x + n.x, y: mid.y + n.y }, { x: mid.x - n.x, y: mid.y - n.y }],
                sides = [area.zone(one), area.zone(two)].sort((p, q) => p - q) as [number, number]
            const [low, high] = sides
            if (low !== high && area.walkable(high) && (low !== EDGE || !area.open)) edges.set(key, { a, b, sides, ...(low === ROOF && high === GROUND && row.barrier === undefined ? { roof: true } : {}) })
            // Uma rocha encostada ou por cima de um telhado continua tapando a visão de quem olha por ele.
            else if (low === ROOF && high === BLOCK) edges.set(key, { a, b, sides })
            else if (row.barrier !== undefined && area.walkable(low) && area.walkable(high)) edges.set(key, { a, b, sides, barrier: row.barrier })
            else if (area.walkable(low) && area.walkable(high) && area.chasm(one) !== area.chasm(two)) edges.set(key, { a, b, sides, void: true })
        }
    }
    return { points, edges: [...edges.values()] }
}

/** Trechos seguidos entre os mesmos dois lados formam uma linha só. */
function chain({ points, edges }: { points: Point[]; edges: Edge[] }): Chain[] {
    const around = new Map<number, Edge[]>()
    for (const edge of edges) for (const id of [edge.a, edge.b]) around.set(id, [...(around.get(id) ?? []), edge])
    const label = (edge: Edge) => `${edge.sides}|${edge.barrier}|${edge.void}|${edge.roof}`
    const joint = (id: number) => {
        const list = around.get(id)!
        return list.length !== 2 || label(list[0]!) !== label(list[1]!)
    }
    const used = new Set<Edge>(),
        result: Chain[] = []
    const walk = (start: number, first: Edge) => {
        const ids = [start]
        let edge: Edge | undefined = first,
            here = start
        while (edge) {
            used.add(edge)
            here = edge.a === here ? edge.b : edge.a
            ids.push(here)
            edge = here === start || joint(here) ? undefined : around.get(here)!.find((next) => !used.has(next))
        }
        const closed = here === start
        result.push({ points: (closed ? ids.slice(0, -1) : ids).map((id) => points[id]!), closed, pinned: closed && joint(start), sides: first.sides, barrier: first.barrier, void: first.void, roof: first.roof })
    }
    for (const [id, list] of around) if (joint(id)) for (const edge of list) if (!used.has(edge)) walk(id, edge)
    for (const edge of edges) if (!used.has(edge)) walk(edge.a, edge)
    return result
}
function reduce(points: Point[], tolerance: number): Point[] {
    if (points.length < 3) return points
    const s = { a: points[0]!, b: points.at(-1)! }
    let index = 0,
        worst = tolerance
    for (let i = 1; i < points.length - 1; i++) {
        const { distance } = projectPointToSegment(points[i]!, s)
        if (distance > worst) {
            worst = distance
            index = i
        }
    }
    return index ? [...reduce(points.slice(0, index + 1), tolerance).slice(0, -1), ...reduce(points.slice(index), tolerance)] : [s.a, s.b]
}
function simplify(row: Chain, tolerance: number): Chain[] {
    if (!row.closed) return [{ ...row, points: reduce(row.points, tolerance) }]
    const first = row.points[0]!,
        far = row.points.reduce((best, p, i) => (length(diff(p, first)) > length(diff(row.points[best]!, first)) ? i : best), 0)
    const ring = [...reduce(row.points.slice(0, far + 1), tolerance).slice(0, -1), ...reduce([...row.points.slice(far), first], tolerance).slice(0, -1)]
    // O ponto de partida pode ter ficado no meio de um trecho reto.
    if (!row.pinned && ring.length > 3 && projectPointToSegment(ring[0]!, { a: ring.at(-1)!, b: ring[1]! }).distance <= 1e-3) ring.shift()
    return ring.length > 2 ? [{ ...row, points: ring }] : []
}

/** Linha medida por comprimento, para abrir vãos em trechos retos ou curvos. */
function measure(points: Point[]) {
    const marks = [0]
    for (let i = 1; i < points.length; i++) marks.push(marks[i - 1]! + length(diff(points[i]!, points[i - 1]!)))
    const total = marks.at(-1)!
    const point = (s: number) => {
        const i = Math.max(1, marks.findIndex((mark) => mark >= s - 1e-9))
        // Num vértice, vale o próprio vértice: recalculado, ele sairia do lugar por arredondamento.
        for (const k of [i - 1, i]) if (Math.abs(marks[k]! - s) <= 1e-6) return points[k]!
        const size = marks[i]! - marks[i - 1]!
        return at({ a: points[i - 1]!, b: points[i]! }, size ? Math.min(1, Math.max(0, (s - marks[i - 1]!) / size)) : 0)
    }
    const nearest = (p: Point) => {
        let best = { distance: Infinity, s: 0 }
        for (let i = 1; i < points.length; i++) {
            const q = projectPointToSegment(p, { a: points[i - 1]!, b: points[i]! })
            if (q.distance < best.distance) best = { distance: q.distance, s: marks[i - 1]! + q.t * (marks[i]! - marks[i - 1]!) }
        }
        return best
    }
    const part = (from: number, to: number) => [point(from), ...points.filter((_, i) => marks[i]! > from + 1e-6 && marks[i]! < to - 1e-6), point(to)]
    const corners = [0, ...marks.filter((_, i) => {
        if (!i || i === points.length - 1) return false
        const a = diff(points[i]!, points[i - 1]!),
            b = diff(points[i + 1]!, points[i]!)
        return a.x * b.x + a.y * b.y < SHARP * length(a) * length(b)
    }), total]
    return { total, point, nearest, part, corners }
}
type Cut = { from: number; to: number; access?: number; door?: Wall["door"] }
/** Trecho com a largura pedida em volta de `s`, sem dobrar quina quando o lado reto comporta. */
function opening(line: ReturnType<typeof measure>, s: number, width: number, cuts: Cut[]): Cut | undefined {
    const end = Math.max(1, line.corners.findIndex((mark, i) => i > 0 && mark >= s - 1e-6)),
        straight = [line.corners[end - 1]!, line.corners[end]!] as const,
        [low, high] = straight[1] - straight[0] >= 1 - 1e-6 ? straight : ([0, line.total] as const)
    const target = Math.min(width, high - low)
    if (target < 1 - 1e-6) return
    const reach = (center: number, half: number) => {
        const middle = Math.min(high - half, Math.max(low + half, center))
        return { from: middle - half, to: middle + half }
    }
    let half = target / 2,
        cut = reach(s, half)
    // Numa curva, o vão reto é menor que o arco.
    while (length(diff(line.point(cut.to), line.point(cut.from))) < target - 1e-6 && 2 * half < high - low - 1e-6) cut = reach(s, (half = Math.min((high - low) / 2, half + 0.02)))
    if (length(diff(line.point(cut.to), line.point(cut.from))) < 1 - 1e-6) return
    const taken = (row: Cut) => cuts.some((other) => row.from < other.to - 1e-6 && row.to > other.from + 1e-6)
    if (taken(cut)) {
        const free = cuts.flatMap((other) => [reach(other.to + half, half), reach(other.from - half, half)]).filter((row) => !taken(row) && Math.abs((row.from + row.to) / 2 - s) <= 1)
        if (!free[0]) return
        cut = free[0]
    }
    // Sobra pequena demais para ser parede.
    if (cut.from - low < 0.15 && !taken({ from: low, to: cut.to })) cut.from = low
    if (high - cut.to < 0.15 && !taken({ from: cut.from, to: high })) cut.to = high
    return cut
}
/** Num contorno fechado, a contagem começa numa quina ou longe dos acessos, para nenhum vão cair na emenda. */
function unroll({ points, closed }: Chain, near: Point[]) {
    if (!closed) return points
    const n = points.length
    const score = (i: number) => {
        const p = points[i]!,
            a = diff(p, points[(i + n - 1) % n]!),
            b = diff(points[(i + 1) % n]!, p)
        return (a.x * b.x + a.y * b.y < SHARP * length(a) * length(b) ? 1e6 : 0) + Math.min(1e5, ...near.map((q) => length(diff(p, q))))
    }
    const start = points.reduce((best, _, i) => (score(i) > score(best) ? i : best), 0)
    return [...points.slice(start), ...points.slice(0, start), points[start]!]
}

export type Contours = { walls: Wall[]; portals: Portal[]; problems: Problem[]; area: Regions }
/** Paredes, portas e vãos de uma planta por contornos. Com `problems`, o resultado não serve para uso. */
export function contours(plan: FreePlan, columns: number, rows: number): Contours {
    const area = regions(plan, columns, rows),
        problems: Problem[] = []
    const flag = (path: string, reason: Problem["reason"]) => problems.push({ phase: "geometry", path, reason })
    for (const list of ["floors", "solids", "barriers"] as const)
        plan[list].forEach((row, i) => {
            if (row.shape === "polygon" && selfCrossing(row.points)) flag(`${list}[${i}]`, "crossing")
            if (list === "floors" && row.shape === "tunnel" && row.width < 1) flag(`floors[${i}].width`, "narrow")
        })
    for (const i of overlapping(area)) flag(`floors[${i}]`, "overlap")
    if (problems.length) return { walls: [], portals: [], problems, area }

    const lines = plan.barriers.flatMap((row, barrier) => {
        if (!row.blocks) return []
        if (row.shape !== "line") return ringsOf(row.shape === "tunnel" ? { ...row, curve: false } : row).flatMap((ring) => ring.map((a, i) => ({ a, b: ring[(i + 1) % ring.length]!, barrier })))
        const points = [...lineOf(row)]
        // A ponta que para rente à parede encosta nela.
        for (const [end, before] of [[0, 1], [points.length - 1, points.length - 2]] as const) {
            const a = points[before]!,
                b = points[end]!,
                size = length(diff(b, a)) || 1,
                tip = at({ a, b }, 1 + 0.5 / size)
            if (!area.walkable(area.zone(tip))) points[end] = tip
        }
        return points.slice(1).map((b, i) => ({ a: points[i]!, b, barrier }))
    })
    const count = (list: Chain[]) => list.reduce((n, row) => n + row.points.length, 0)
    let chains: Chain[] = []
    for (const weld of WELDS) {
        const raw = chain(arrange(area, lines, columns, rows, weld))
        for (const tolerance of TOLERANCES) {
            chains = raw.flatMap((row) => simplify(row, tolerance))
            if (count(chains) <= MAX_SEGMENTS) break
        }
        // Duas linhas quase encostadas podem se cruzar depois de simplificadas: aí vale o contorno exato.
        if (tangled(chains)) chains = raw.flatMap((row) => simplify(row, 1e-3))
        if (!tangled(chains)) break
    }
    if (count(chains) > MAX_SEGMENTS) flag(area.open ? "solids" : "floors", "segments")

    const cuts = new Map<Chain, { access: number; point: Point }[]>()
    plan.accesses.forEach((access, i) => {
        if (INNER.includes(access.kind)) {
            if (!settled(area, access)) flag(`accesses[${i}]`, "access")
            return
        }
        const inner = access.kind !== "mouth"
        let best: { row: Chain; score: number } | undefined,
            rock = Infinity
        for (const row of chains) {
            if (row.barrier !== undefined || row.void || row.sides.includes(BLOCK) || row.sides.includes(ROOF)) continue
            const { distance } = measure(row.closed ? [...row.points, row.points[0]!] : row.points).nearest(access),
                score = distance + (area.walkable(row.sides[0]) === inner || area.open ? 0 : 0.25)
            if (distance > REACH) continue
            // Em lugar fechado, do outro lado há outro piso ou a borda do mapa. Na rocha, o vão levaria para dentro da parede.
            if (row.sides[0] === GROUND && !area.open) rock = Math.min(rock, distance)
            else if (!best || score < best.score) best = { row, score }
        }
        if (rock + 0.5 < (best?.score ?? Infinity)) flag(`accesses[${i}]`, "outside")
        else if (best) cuts.set(best.row, [...(cuts.get(best.row) ?? []), { access: i, point: access }])
        // Uma passagem no meio de um piso contínuo já é livre.
        else if (access.kind !== "passage" || !area.walkable(area.zone(access))) flag(`accesses[${i}]`, "access")
    })
    const walls: Wall[] = [],
        portals: Portal[] = []
    for (const row of chains) {
        const asked = cuts.get(row) ?? [],
            line = measure(unroll(row, asked.map(({ point }) => point))),
            open: Cut[] = []
        for (const { access, point } of asked) {
            const { kind, width } = plan.accesses[access]!,
                cut = opening(line, line.nearest(point).s, width, open)
            if (cut) open.push({ ...cut, access, door: kind === "mouth" || kind === "passage" ? undefined : { locked: kind === "locked", secret: kind === "secret" } })
            else flag(`accesses[${access}]`, "crowded")
        }
        let from = 0
        for (const cut of [...open.sort((a, b) => a.from - b.from), { from: line.total, to: line.total } as Cut]) {
            if (cut.from - from > 1e-3) walls.push(...steps(line.part(from, cut.from)).map((s) => ({ ...s, barrier: row.barrier, ...(row.void ? { void: true } : {}), ...(row.roof ? { roof: true } : {}) })))
            from = cut.to
            const s = { a: line.point(cut.from), b: line.point(cut.to) }
            if (cut.access !== undefined) portals.push({ ...s, access: cut.access, outer: row.sides[0] === EDGE })
            if (cut.door) walls.push({ ...s, door: cut.door })
        }
    }
    // A folha reta de uma porta não corta uma saliência do contorno nem passa por cima do ponto em que outra parede encosta.
    for (const portal of portals) {
        const reached = (p: Point) => {
            const q = projectPointToSegment(p, portal)
            return q.t > 1e-6 && q.t < 1 - 1e-6 && q.distance < 1e-3
        }
        const meets = (s: Segment) => [s.a, s.b].some((p) => [portal.a, portal.b].some((q) => length(diff(p, q)) < 1e-6))
        if (walls.some((s) => reached(s.a) || reached(s.b) || (!meets(s) && crosses(s, portal)))) flag(`accesses[${portal.access}]`, "crowded")
    }
    return { walls, portals, problems, area }
}
/** Linhas que se cruzam, se repetem ou terminam no meio de outra: a mesa não aceita. */
function tangled(chains: Chain[]) {
    const lines = chains
        .flatMap(({ points, closed }) => points.flatMap((a, i) => (i < points.length - +!closed ? [{ a, b: points[(i + 1) % points.length]! }] : [])))
        .sort((s, t) => Math.min(s.a.x, s.b.x) - Math.min(t.a.x, t.b.x))
    const ends = (p: Point, s: Segment) => p === s.a || p === s.b
    const inside = (p: Point, s: Segment) => !ends(p, s) && projectPointToSegment(p, s).distance < 1e-5
    return lines.some((s, i) => {
        const right = Math.max(s.a.x, s.b.x) + 1e-5
        for (let j = i + 1; j < lines.length && Math.min(lines[j]!.a.x, lines[j]!.b.x) <= right; j++) {
            const t = lines[j]!
            if (crosses(s, t) || (ends(s.a, t) && ends(s.b, t)) || inside(s.a, t) || inside(s.b, t) || inside(t.a, s) || inside(t.b, s)) return true
        }
        return false
    })
}
const steps = (points: Point[]) => points.slice(1).flatMap((b, i) => (length(diff(b, points[i]!)) > 1e-3 ? [{ a: points[i]!, b }] : []))
/** Lugar andável no ponto, ou encostado nele. */
function settled(area: Regions, { x, y }: Point) {
    return [0, 0.75].some((d) => [[0, 0], [d, 0], [-d, 0], [0, d], [0, -d]].some(([i, j]) => area.walkable(area.zone({ x: x + i!, y: y + j! }))))
}
/** Pisos de grupos diferentes que entram mais de uma célula um no outro. Menos que isso é só o encaixe. */
function overlapping({ floors }: Regions) {
    const found = new Set<number>()
    floors.forEach((one, i) =>
        floors.slice(0, i).forEach((two) => {
            if (one.group === two.group) return
            const [a, b] = [one.area, two.area]
            const both = (x: number, y: number) => covers(a, { x, y }) && covers(b, { x, y })
            for (let y = Math.max(a.top, b.top) + 0.5; y < Math.min(a.bottom, b.bottom) - 0.5; y += 0.25)
                for (let x = Math.max(a.left, b.left) + 0.5; x < Math.min(a.right, b.right) - 0.5; x += 0.25)
                    if (both(x, y) && both(x - 0.5, y) && both(x + 0.5, y) && both(x, y - 0.5) && both(x, y + 0.5)) return void found.add(i)
        }),
    )
    return found
}

const STEP = 0.25,
    HALF = 0.48
/** Uma barreira que a planta declara fechada pode isolar de propósito; qualquer outra parede, não. */
export type Blocking = Segment & { barrier?: boolean }
/**
 * Por onde um token de uma célula anda, em pontos a cada quarto de célula: o centro da célula não serve num túnel diagonal ou
 * curvo. Portas contam como abertas; quem chama já as tirou de `blocking`. Um abismo não é piso.
 */
export function circulation(plan: FreePlan, area: Regions, blocking: Blocking[], portals: Portal[], columns: number, rows: number): Problem[] {
    const problems: Problem[] = []
    const flag = (path: string, reason: Problem["reason"]) => problems.push({ phase: "geometry", path, reason })
    const wide = columns / STEP,
        tall = rows / STEP
    const spot = (k: number) => ({ x: ((k % wide) + 0.5) * STEP, y: (Math.floor(k / wide) + 0.5) * STEP })
    const zones = Int16Array.from({ length: wide * tall }, (_, k) => area.zone(spot(k))),
        plain = blocking.filter((s) => !s.barrier)
    const arrivals = plan.accesses.flatMap((access, i) => {
        if (INNER.includes(access.kind)) return [{ i, point: access as Point, radius: 1.25 }]
        const portal = portals.find((row) => row.access === i)
        return portal?.outer ? [{ i, point: at(portal, 0.5), radius: 1 + length(diff(portal.b, portal.a)) / 2 }] : []
    })
    if (!area.open && !arrivals.length) return [{ phase: "geometry", path: "accesses", reason: "arrival" }]
    const chasms = plan.features.some((row) => row.kind === "chasm")

    /** O alcance a partir das chegadas com estas paredes. */
    const explore = (walls: Segment[]) => {
        const near: Segment[][] = Array.from({ length: columns * rows }, () => [])
        for (const s of walls)
            for (let y = Math.max(0, Math.floor(Math.min(s.a.y, s.b.y) - 1)); y <= Math.min(rows - 1, Math.floor(Math.max(s.a.y, s.b.y) + 1)); y++)
                for (let x = Math.max(0, Math.floor(Math.min(s.a.x, s.b.x) - 1)); x <= Math.min(columns - 1, Math.floor(Math.max(s.a.x, s.b.x) + 1)); x++)
                    if (projectPointToSegment({ x: x + 0.5, y: y + 0.5 }, s).distance < 1.6) near[y * columns + x]!.push(s)
        const beside = (p: Point) => near[Math.min(rows - 1, Math.max(0, Math.floor(p.y))) * columns + Math.min(columns - 1, Math.max(0, Math.floor(p.x)))]!
        const closest = (p: Point) => {
            let best: { distance: number; point: Point } | undefined
            for (const s of beside(p)) {
                const q = projectPointToSegment(p, s)
                if (!best || q.distance < best.distance) best = q
            }
            return best
        }
        /** 2: cabe um token, com o centro ajustado até um quarto de célula; 1: só um vão estreito; 0: nada. */
        const state = new Uint8Array(wide * tall)
        for (let k = 0; k < state.length; k++) {
            const start = spot(k)
            if (!area.walkable(zones[k]!) || (chasms && area.chasm(start))) continue
            let p = start,
                q = closest(p)
            const first = q?.distance ?? Infinity
            for (let pass = 0; pass < 3 && q && q.distance < HALF && q.distance > 1e-6; pass++) {
                const push = Math.min(0.12, 0.5 - q.distance) / q.distance
                p = { x: p.x + (p.x - q.point.x) * push, y: p.y + (p.y - q.point.y) * push }
                q = closest(p)
            }
            const fits = (q?.distance ?? Infinity) >= HALF && length(diff(p, start)) <= 0.26 && !(chasms && brink(p))
            state[k] = fits ? 2 : first >= STEP / 2 ? 1 : 0
        }
        const flood = (level: number, seeds: number[]) => {
            const seen = new Uint8Array(state.length),
                queue = seeds.filter((k) => state[k]! >= level)
            for (const k of queue) seen[k] = 1
            for (const k of queue) {
                const x = k % wide,
                    y = Math.floor(k / wide),
                    here = spot(k),
                    close = beside(here)
                for (let j = Math.max(0, y - 1); j <= Math.min(tall - 1, y + 1); j++)
                    for (let i = Math.max(0, x - 1); i <= Math.min(wide - 1, x + 1); i++) {
                        const next = j * wide + i
                        if (seen[next] || state[next]! < level || close.some((s) => blocked(s, { a: here, b: spot(next) }))) continue
                        seen[next] = 1
                        queue.push(next)
                    }
            }
            return seen
        }
        /** Pontos livres mais perto de uma chegada, sem atravessar parede. */
        const around = (p: Point, radius: number, level: number) => {
            const found: number[] = []
            for (let y = Math.max(0, Math.floor((p.y - radius) / STEP)); y <= Math.min(tall - 1, Math.floor((p.y + radius) / STEP)); y++)
                for (let x = Math.max(0, Math.floor((p.x - radius) / STEP)); x <= Math.min(wide - 1, Math.floor((p.x + radius) / STEP)); x++) {
                    const k = y * wide + x
                    if (state[k]! >= level && !walls.some((s) => blocked(s, { a: p, b: spot(k) }))) found.push(k)
                }
            return found
        }
        const seeds = (level: number) => {
            const found = arrivals.flatMap(({ point, radius }) => around(point, radius, level))
            if (!area.open) return found
            const ground = [...zones.keys()].filter((k) => zones[k] === GROUND && state[k]! >= level),
                border = ground.filter((k) => Math.min(k % wide, wide - 1 - (k % wide), Math.floor(k / wide), tall - 1 - Math.floor(k / wide)) < 3)
            return [...found, ...(border.length ? border : ground)]
        }
        return { state, flood, around, reached: flood(2, seeds(2)), loose: flood(1, seeds(1)) }
    }
    /** O token encostaria no vazio. */
    const brink = (p: Point) => Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4).some((turn) => area.chasm({ x: p.x + 0.35 * Math.cos(turn), y: p.y + 0.35 * Math.sin(turn) }))

    const { state, flood, around, reached, loose } = explore(blocking),
        // Sem as barreiras: o que só elas separam foi isolado de propósito.
        beyond = plain.length < blocking.length ? explore(plain) : null
    for (const { i, point, radius } of arrivals) if (!around(point, radius, 2).length) flag(`accesses[${i}]`, "narrow")
    /** Uma fresta por onde só um token não passa é erro, também ao lado de uma barreira. */
    const sealed = (k: number) => !!beyond?.reached[k] && !loose[k]
    const floors = plan.floors.map(() => ({ free: 0, reached: 0, loose: 0 })),
        lost = new Set<number>()
    for (let k = 0; k < state.length; k++) {
        if (zones[k]! < 0) continue
        const row = floors[area.floorAt(spot(k))]
        if (!row) continue
        if (loose[k] || beyond?.loose[k]) row.loose++
        if (state[k] !== 2) continue
        row.free++
        if (reached[k] || sealed(k)) row.reached++
        else lost.add(k)
    }
    floors.forEach((row, i) => {
        // Um nicho menor que um token só enfeita; num túnel, é passagem estreita.
        if (!row.free && plan.floors[i]!.shape !== "tunnel") return
        if (!row.reached) flag(`floors[${i}]`, row.loose ? "narrow" : "isolated")
    })
    // Um piso atendido em parte: o pedaço cortado também conta, a partir de quatro células.
    if (!problems.length)
        while (lost.size) {
            const first = lost.values().next().value!,
                part = flood(2, [first]),
                before = lost.size
            for (const k of lost) if (part[k]) lost.delete(k)
            if ((before - lost.size) * STEP * STEP >= 4) flag(`floors[${area.floorAt(spot(first))}]`, part.some((v, k) => v && (loose[k] || beyond?.loose[k])) ? "narrow" : "isolated")
        }
    // Uma correção não pode fechar um acesso declarado, mesmo havendo outro.
    for (const portal of portals) {
        const v = diff(portal.b, portal.a),
            size = length(v),
            n = { x: (-v.y / size) * 0.5, y: (v.x / size) * 0.5 }
        const free = [0.5, 0.35, 0.65, 0.2, 0.8].some((t) => {
            const p = at(portal, t)
            return !plain.some((s) => crosses(s, { a: { x: p.x + n.x, y: p.y + n.y }, b: { x: p.x - n.x, y: p.y - n.y } }))
        })
        if (!free) flag(`accesses[${portal.access}]`, "narrow")
    }
    return problems
}
