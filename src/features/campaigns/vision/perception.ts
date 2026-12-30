import type { Lamp as LightLamp, Watcher } from "@/features/vtt-engine/contracts"
import { spatialIndex } from "../barriers/collision"
import type { Segment } from "../barriers/schema"
import type { Grid } from "../maps/schema"
import type { Point } from "../maps/geometry"
import type { Shape } from "../tokens/schema"
import { normal, type Ambient } from "./schema"
import { field, spans } from "./geometry"
import type { Rect } from "./light-channels"
import type { Eye, Lamp } from "./scene"
export type Source = Shape & { responsible?: string | null; public: boolean; missing?: boolean }
export function eligible(t: Source, member: string, shared: boolean) {
    const s = t.sight ?? normal
    return (
        t.public &&
        !!t.responsible &&
        s.enabled &&
        !s.suspended &&
        (shared ? s.shared : t.responsible === member) &&
        (t.kind === "character" || (t.kind === "npc" && s.member === t.responsible))
    )
}
export const rgb = (color: string) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255)
/** Claridade mínima do mapa para o mestre: ele enxerga também o que está no escuro. */
export const ownerFloor = 0.42
export const ambientBase = ({ level, intensity }: Pick<Ambient, "level" | "intensity">) =>
    level === "dark" ? 0 : intensity * (level === "dim" ? 0.48 : 1)
type Placed = Pick<Source, "position" | "rotation">
/** A luz de um token em pixels do mapa. */
export const lampOf = (t: Placed, l: Lamp, unit: number) =>
    ({
        origin: { x: t.position.x, y: t.position.y },
        radius: (l.bright + l.dim) * unit,
        direction: t.rotation + l.direction,
        angle: l.angle,
        bright: l.bright * unit,
        power: l.intensity,
        color: rgb(l.color),
    }) satisfies LightLamp
export function lightField(t: Placed, l: Lamp, tree: ReturnType<typeof spatialIndex>, unit: number) {
    const { origin, radius, direction, angle, ...light } = lampOf(t, l, unit)
    return { ...field(origin, radius, direction, angle, tree), ...light }
}
export function lightFields(items: Source[], tree: ReturnType<typeof spatialIndex>, unit: number) {
    return items.flatMap((t) => (t.light?.enabled && t.light.intensity && !t.missing ? [lightField(t, t.light, tree, unit)] : []))
}
/** Campos de visão dos tokens que enxergam por `member`; com visão compartilhada, os de todo o grupo. */
export function observerFields(items: Source[], tree: ReturnType<typeof spatialIndex>, unit: number, member: string, shared: boolean) {
    return items.filter((t) => eligible(t, member, shared)).map((t) => observerField(t, tree, unit))
}
export function observerField(t: Placed & { sight?: Eye }, tree: ReturnType<typeof spatialIndex>, unit: number) {
    const { origin, radius, direction, angle, dark } = watcherOf(t, unit)
    return { ...field(origin, radius, direction, angle, tree), dark }
}
/** Os olhos de um token em pixels do mapa. */
export function watcherOf(t: Placed & { sight?: Eye }, unit: number): Watcher {
    const s = t.sight ?? normal
    return { origin: t.position, radius: s.range * unit, direction: t.rotation + s.direction, angle: s.angle, dark: s.dark * unit }
}
type Fields = { observers: ReturnType<typeof observerField>[]; lights: ReturnType<typeof lightField>[]; base: number; tone: number[] }
/** Cor de um ponto para quem enxerga por `observers`, ou `null` se ele não é visto. */
export function sampler({ observers, lights, base, tone }: Fields, owner = false) {
    return (p: Point) => {
        let seen = owner,
            dark = false
        for (const o of observers) {
            const r = o.distance(p)
            if (r !== Infinity) {
                seen = true
                if (o.dark && r <= o.dark) {
                    dark = true
                    break
                }
            }
        }
        if (!seen) return null
        let power = base,
            red = tone[0] * base,
            green = tone[1] * base,
            blue = tone[2] * base,
            weight = base
        for (const l of lights) {
            const r = l.distance(p)
            if (r === Infinity) continue
            const w = l.power * falloff(r, l.bright, l.radius)
            power = Math.max(power, w)
            weight += w
            red += w * l.color[0]
            green += w * l.color[1]
            blue += w * l.color[2]
        }
        if (!power) return owner || dark ? [0.45, 0.45, 0.45, dark ? 1 : 0] : null
        const v = (dark ? 1 : Math.max(owner ? ownerFloor : 0.1, power)) / weight
        return [red * v, green * v, blue * v, 0]
    }
}
/** O mesmo que `sampler` responder uma cor, sem misturar as luzes: para na primeira que basta. */
function seer({ observers, lights, base }: Fields, owner: boolean) {
    const lit = (p: Point) => base > 0 || lights.some((l) => l.power > 0 && l.distance(p) !== Infinity)
    return (p: Point) => {
        if (owner) return true
        let seen = false
        for (const o of observers) {
            const r = o.distance(p)
            if (r === Infinity) continue
            if (o.dark && r <= o.dark) return true
            seen = true
        }
        return seen && lit(p)
    }
}
/** Máximo de pontos conferidos num traço. */
export const LONGEST = 16384
/** Pontos entre dois vértices, dois por pixel. */
export const steps = (a: Point, b: Point) => Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 2))
/** Pontos conferidos num traço, dois por pixel. `null` no fim: o traço é longo demais para ser conferido. */
export function* samples(points: Point[]): Generator<Point | null, void> {
    let budget = LONGEST
    for (const [i, b] of points.entries()) {
        const a = points[i - 1] ?? b,
            n = steps(a, b)
        if ((budget -= n) < 0) {
            yield null
            return
        }
        for (let j = 1; j <= n; j++) yield { x: a.x + ((b.x - a.x) * j) / n, y: a.y + ((b.y - a.y) * j) / n }
    }
}
/** O que `member` percebe com estes campos de visão e luz. */
export function perceive(fields: Fields, member: string, owner = false) {
    const sample = sampler(fields, owner)
    const sees = seer(fields, owner)
    function path(points: Point[]) {
        for (const p of samples(points)) if (!p || !sees(p)) return false
        return true
    }
    // Num cone de mais de meia volta, `spans` nunca aprova.
    const quick = owner || fields.observers.some((o) => o.angle <= 180 || o.angle >= 360)
    function* whole(rect: Rect): Generator<undefined, boolean> {
        if (owner) return true
        for (const o of fields.observers) if (o.dark && (yield* spans(o, rect, Math.min(o.dark, o.radius)))) return true
        let lit = fields.base > 0
        for (const l of fields.lights) {
            if (lit) break
            lit = l.power > 0 && (yield* spans(l, rect, l.radius))
        }
        if (lit) for (const o of fields.observers) if (yield* spans(o, rect, o.radius)) return true
        return false
    }
    /** Todo o recorte é visto, sem conferir ponto a ponto. `false` não quer dizer oculto. Pode ser feito aos poucos, como `spans`. `undefined`: nenhum observador permite. */
    const covers = (rect: Rect) => (quick ? whole(rect) : undefined)
    /** O token aparece com o centro em `position`. O próprio personagem aparece mesmo no escuro. */
    const finds = (t: Source, position = t.position) =>
        owner || (t.public && ((t.kind === "character" && member === t.responsible) || sees(position)))
    return { sample, sees, covers, path, finds }
}
export function perception(items: Source[], segments: Segment[], grid: Grid, ambient: Ambient, member: string, owner = false) {
    const tree = spatialIndex(segments),
        unit = grid.size / grid.distance
    const observers = observerFields(items, tree, unit, member, ambient.shared)
    const lights = lightFields(items, tree, unit)
    const base = ambientBase(ambient),
        tone = rgb(ambient.color)
    const view = perceive({ observers, lights, base, tone }, member, owner)
    const ids = new Set(items.filter((t) => view.finds(t)).map((t) => t.id))
    return { ids, ...view, observers, lights, base, tone, empty: !owner && !observers.length }
}
export function falloff(r: number, bright: number, radius: number) {
    if (r <= bright) return 1 - (0.22 * r) / Math.max(1, bright)
    return 0.78 - (0.71 * (r - bright)) / (radius - bright)
}
