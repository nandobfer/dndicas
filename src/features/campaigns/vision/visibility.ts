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
type Entry = { paths: Point[][]; rect: Rect; /** Longo demais: a sala nunca o entrega durante um arraste. */ long: boolean; key?: string; visible: boolean; rest?: Iterator<undefined, boolean>; /** A aprovação de uma vez não bastou: faltam os pontos. */ slow?: boolean }
/** Tempo por quadro para todas as conferências, em ms, e passos (uma parede ou um ponto) entre duas leituras do relógio. */
const SPAN = 1.5,
    /** Parte dele que os pontos podem gastar. O resto fica para aprovar de uma vez os traços em área livre, em qualquer ordem. */
    POINTS = SPAN / 2,
    STRIDE = 8
/**
 * A regra da sala refeita a cada quadro, sem parar o desenho, em três etapas com tempo contado: o traço todo em área livre é aprovado de uma vez, um olhar
 * esparso descarta barato o que saiu da visão, e a conferência completa decide o resto. No quadro seguinte, continua de onde parou. Enquanto ela não termina, o traço fica oculto: a aprovação anterior era de outra visão.
 */
export function revealer(grid: Grid, reach: (rect: Rect) => string, sees: (p: Point) => boolean, covers?: (rect: Rect) => Generator<undefined, boolean>) {
    let known = new WeakMap<Target, Entry>()
    let left = SPAN,
        points = POINTS,
        unsettled = false
    function* check(own: Entry): Generator<undefined, boolean> {
        own.slow = false
        if (covers && (yield* covers(own.rect))) return true
        own.slow = true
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
    return {
        /** Chame quando as posições forem relidas. */
        begin() {
            left = SPAN
            points = POINTS
            unsettled = false
        },
        /** Esquece tudo: uma conferência parada no meio guarda a geometria da visão. */
        clear: () => void (known = new WeakMap()),
        /** Alguma conferência ficou para o próximo quadro. */
        pending: () => unsettled,
        shows(target: Target) {
            let own = known.get(target)
            if (!own) known.set(target, (own = open(target)))
            const key = reach(own.rect),
                settle = (visible: boolean) => {
                    own.rest = undefined
                    return (own.visible = visible)
                }
            // Só é refeito quando muda algo que alcança a área do traço.
            if (own.key !== key) {
                own.key = key
                own.rest = undefined
                if (!key || own.long) return settle(false)
                own.rest = check(own)
            }
            if (!own.rest) return own.visible
            const began = performance.now(),
                spend = (ms: number) => {
                    left -= ms
                    if (own.slow) points -= ms
                }
            let spent = 0
            while (spent < (own.slow ? Math.min(left, points) : left)) {
                for (let i = 0; i < STRIDE; i++) {
                    const { value, done } = own.rest.next()
                    if (done) {
                        spend(performance.now() - began)
                        return settle(value)
                    }
                }
                spent = performance.now() - began
            }
            spend(spent)
            unsettled = true
            return false
        },
    }
}
