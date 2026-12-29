import { shapeBounds, shapeWorldPoints } from "../drawings/geometry"
import type { Shape } from "../drawings/schema"
import type { Point } from "../maps/geometry"
import type { Grid } from "../maps/schema"
import type { Visual } from "../tools/schema"
import type { Rect } from "./light-channels"
import { LONGEST, samples, steps } from "./perception"

/** O que decide se um traço aparece. A sala filtra o que envia por aqui, e o navegador esconde na hora o que saiu da visão. */
export type Seer = { sees: (p: Point) => boolean; path: (points: Point[]) => boolean; grid: Grid }
/** Traços que precisam estar inteiros na visão para o desenho aparecer. */
export function shapePaths(shape: Shape, grid: Grid) {
    const world = shapeWorldPoints(shape),
        same = world.length === shape.points.length && world.every((p, i) => p.x === shape.points[i].x && p.y === shape.points[i].y),
        paths = same ? [shape.points] : [shape.points, world]
    if (shape.kind === "circle" || shape.kind === "ellipse" || shape.kind === "measure" || shape.fill) {
        const { min, max } = shapeBounds(shape, grid)
        paths.push([min, { x: min.x, y: max.y }, max, { x: max.x, y: min.y }, min])
    }
    return paths
}
export const visibleShape = (view: Pick<Seer, "path" | "grid">, shape: Shape) => shapePaths(shape, view.grid).every((points) => view.path(points))
export function visibleVisual(view: Seer, value: Visual) {
    return "at" in value ? view.sees(value.at) : "shape" in value ? visibleShape(view, value.shape) : view.path(value.points)
}

/** Pontos olhados na hora em cada traço, antes da conferência completa. */
const GLANCE = 16
function* glance(points: Point[]) {
    const last = points.length - 1,
        parts = last ? Math.max(1, Math.floor(GLANCE / last)) : 1
    for (let i = 0; i <= last; i += Math.max(1, Math.floor(last / GLANCE)))
        for (let j = 0; j < (i < last ? parts : 1); j++) {
            const a = points[i],
                b = points[i + 1] ?? a
            yield { x: a.x + ((b.x - a.x) * j) / parts, y: a.y + ((b.y - a.y) * j) / parts }
        }
    yield points[last]
}
type Target = Shape | Exclude<Visual, { at: Point }>
/** Conferência de um recorte, que pode atravessar quadros. */
type Proof = { rect: Rect; key?: string; /** Quadro da chave. */ turn?: number; visible: boolean; rest?: Iterator<undefined, boolean>; /** A aprovação de uma vez não bastou ou ficou cara: gasta só a parte dos pontos. */ slow?: boolean }
/** Traços vizinhos, aprovados juntos quando a área de todos está livre. */
type Group = Proof
type Entry = Proof & { paths: Point[][]; /** Longo demais: a sala nunca o entrega durante um arraste. */ long: boolean; /** Do maior para o menor. */ groups?: Group[] }
/** Tempo por quadro para todas as conferências, em ms, e passos (uma parede ou um ponto) entre duas leituras do relógio. */
const SPAN = 1.5,
    /** Parte dele que os pontos podem gastar. O resto fica para aprovar de uma vez os traços em área livre. */
    POINTS = SPAN / 2,
    /** Parte que as provas de grupo podem gastar por inteiro, mesmo numa só: a do grupo maior pode aprovar todos os traços. */
    CROWD = SPAN / 6,
    /** Reserva para quando ela acaba sem resposta. Cada prova usa até metade do que resta, e a vez passa ao grupo menor ou ao traço. */
    SPLIT = SPAN / 12,
    /** Passos de uma prova barata de um traço. */
    PROBE = 32,
    STRIDE = 8,
    /** Traços no menor grupo, e quantos podem estar fora de lugar antes de refazer os grupos. */
    LEAF = 4,
    LOOSE = 16
/**
 * A regra da sala refeita a cada quadro, sem parar o desenho, em três etapas com tempo contado: o traço todo em área livre é aprovado de uma vez, um olhar
 * esparso descarta barato o que saiu da visão, e a conferência completa decide o resto. A aprovação de uma vez
 * vale para grupos de vizinhos, divididos só onde ela falha: o custo segue o relevo da cena, e não a quantidade de traços. No quadro seguinte, continua de onde parou. Enquanto ela não termina, o traço fica oculto: a aprovação anterior era de outra visão.
 */
export function revealer(grid: Grid, reach: (rect: Rect) => string, sees: (p: Point) => boolean, covers?: (rect: Rect) => Generator<undefined, boolean> | undefined) {
    let known = new WeakMap<Target, Entry>()
    let left = SPAN,
        points = POINTS,
        crowd = CROWD + SPLIT,
        unsettled = false,
        turn = 0,
        grouped = 0
    function* check(own: Entry): Generator<undefined, boolean> {
        const proof = covers?.(own.rect)
        if (proof) {
            let step = proof.next()
            for (let i = 1; !step.done; step = proof.next(), i++) {
                if (i === PROBE) own.slow = true
                yield
            }
            if (step.value) return true
        }
        if (!own.slow) {
            own.slow = true
            yield
        }
        for (const look of [glance, samples])
            for (const path of own.paths)
                for (const p of look(path)) {
                    if (!p || !sees(p)) return false
                    yield
                }
        return true
    }
    const open = (target: Target): Entry => {
        const shape = "shape" in target ? target.shape : "rotation" in target ? target : undefined,
            paths = shape ? shapePaths(shape, grid) : [(target as { points: Point[] }).points]
        let [x, y, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity]
        for (const p of paths.flat()) {
            x = Math.min(x, p.x)
            y = Math.min(y, p.y)
            right = Math.max(right, p.x)
            bottom = Math.max(bottom, p.y)
        }
        const long = paths.some((points) => points.reduce((sum, p, i) => sum + steps(points[i - 1] ?? p, p), 0) > LONGEST)
        return { paths, long, rect: [x - 1, y - 1, right - x + 2, bottom - y + 2], visible: false }
    }
    function group(entries: Entry[], above: Group[] = []) {
        const left = Math.min(...entries.map((e) => e.rect[0])),
            top = Math.min(...entries.map((e) => e.rect[1])),
            width = Math.max(...entries.map((e) => e.rect[0] + e.rect[2])) - left,
            height = Math.max(...entries.map((e) => e.rect[1] + e.rect[3])) - top,
            groups = [...above, { rect: [left, top, width, height] as Rect, visible: false }]
        if (entries.length <= LEAF) {
            for (const e of entries) e.groups = groups
            return
        }
        const axis = width >= height ? 0 : 1,
            center = (e: Entry) => e.rect[axis] + e.rect[axis + 2] / 2,
            sorted = [...entries].sort((a, b) => center(a) - center(b)),
            // Na metade do espaço, para conjuntos afastados se separarem logo.
            half = sorted.findIndex((e) => center(e) > (center(sorted[0]) + center(sorted.at(-1)!)) / 2),
            mid = half > 0 ? half : sorted.length >> 1
        group(sorted.slice(0, mid), groups)
        group(sorted.slice(mid), groups)
    }
    const entryOf = (target: Target) => {
        let own = known.get(target)
        if (!own) known.set(target, (own = open(target)))
        return own
    }
    /** Avança a conferência no tempo que resta. `cheap`: só a parte barata, que não conta no tempo dos pontos. `undefined`: não terminou. */
    function run(own: Proof, cheap = false): boolean | undefined {
        if (!own.rest) return own.visible
        const { slow } = own
        if (cheap && slow) return
        const began = performance.now(),
            limit = slow ? Math.min(left, points) : left,
            spend = (ms: number) => {
                left -= ms
                if (slow) points -= ms
            }
        let spent = 0
        while (spent < limit && own.slow === slow) {
            for (let i = 0; i < STRIDE && own.slow === slow; i++) {
                const { value, done } = own.rest.next()
                if (done) {
                    spend(performance.now() - began)
                    own.rest = undefined
                    return (own.visible = value)
                }
            }
            spent = performance.now() - began
        }
        spend(spent)
        if (cheap) return
        // Cada parte paga a sua conta.
        if (own.slow !== slow) return run(own)
        unsettled = true
    }
    /** Os grupos valem para as posições deste quadro, como cada traço. */
    function together(groups: Group[]) {
        for (const g of groups) {
            if (g.turn !== turn) {
                g.turn = turn
                const key = reach(g.rect)
                if (g.key !== key) {
                    g.key = key
                    g.visible = false
                    g.rest = key ? covers?.(g.rect) : undefined
                }
            }
            if (g.rest && Math.min(left, crowd) > 0) {
                const began = performance.now(),
                    share = Math.min(left, crowd > SPLIT ? crowd - SPLIT : crowd / 2)
                let step = g.rest.next()
                for (let i = 1; !step.done && (i % STRIDE || performance.now() - began < share); i++) step = g.rest.next()
                g.visible = !!step.done && step.value
                g.rest = undefined
                const spent = performance.now() - began
                left -= spent
                crowd -= spent
            }
            if (g.visible) return true
        }
        return false
    }
    /** Só recomeça quando muda algo que alcança a área do traço. */
    function start(own: Entry) {
        const key = own.turn === turn ? own.key : reach(own.rect)
        own.turn = turn
        if (own.key !== key) {
            own.key = key
            own.slow = own.visible = false
            own.rest = key && !own.long ? check(own) : undefined
        }
        if (own.rest && !own.slow && own.groups && together(own.groups)) {
            own.rest = undefined
            own.visible = true
        }
    }
    return {
        /** Chame quando as posições forem relidas. */
        begin() {
            left = SPAN
            points = POINTS
            crowd = CROWD + SPLIT
            unsettled = false
            turn++
        },
        /**
         * Os desenhos que este quadro vai consultar: junta os vizinhos e faz a parte barata de todos, para um traço caro no começo da lista não
         * tirar a vez dos outros. Só refaz os grupos quando muitos entraram ou saíram.
         */
        gather(targets: readonly Target[]) {
            if (!covers) return
            const entries = targets.map(entryOf).filter((e) => !e.long),
                placed = entries.filter((e) => e.groups).length
            if (entries.length && entries.length - placed + grouped - placed > LOOSE) {
                group(entries)
                grouped = entries.length
            }
            for (const own of entries) {
                start(own)
                run(own, true)
            }
        },
        /** Esquece tudo: uma conferência parada no meio guarda a geometria da visão. */
        clear() {
            known = new WeakMap()
            grouped = 0
        },
        /** Alguma conferência ficou para o próximo quadro. */
        pending: () => unsettled,
        shows(target: Target) {
            const own = entryOf(target)
            start(own)
            return run(own) ?? false
        },
    }
}
