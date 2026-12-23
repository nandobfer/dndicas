import { z } from "zod"
import type { Point } from "../maps/geometry"
import { type Environment } from "./environment"
import { featureKind, layout, light, solidKind, type Layout } from "./schema"

/** Plantas de ambiente aberto (DND-154): terreno contínuo, caminhos, elementos e poucos sólidos que bloqueiam. */

/** O que ocupa uma célula: índice da sala (≥ 0) ou um destes. */
export const TERRAIN = -1,
    BUILT = -2,
    ROCK = -3,
    OUTSIDE = -4

const LIMITS = { rooms: 100, openings: 500, lights: 100, paths: 40, features: 200, solids: 200, points: 60 }
const label = z.string().trim().min(1).transform((value) => value.slice(0, 120)),
    number = z.number().finite()
const box = z.object({ name: label, x: number, y: number, w: number.positive(), h: number.positive() })
/**
 * Tolerante com o que não muda a geometria, para não perder uma geração já paga por um detalhe. As listas que formam a planta
 * podem vir vazias, mas precisam vir: sem elas, um objeto de erro passaria por terreno vazio.
 */
const outdoorAnswer = z.object({
    lights: z.array(z.unknown()).default([]),
    paths: z.array(z.object({ name: label.catch("caminho"), width: number.positive(), points: z.array(z.object({ x: number, y: number })).min(2) })),
    features: z.array(box.extend({ kind: featureKind.catch("object") })),
    solids: z.array(box.extend({ kind: solidKind.catch("building") })),
})
const mixedAnswer = outdoorAnswer.extend({ rooms: z.array(z.unknown()), openings: z.array(z.unknown()) })

const within = (value: number, max: number) => Math.min(max, Math.max(0, value))
/** Recorta pela área do mapa; fora dela ou sem área, sai. */
function clip<T extends { x: number; y: number; w: number; h: number }>(row: T, columns: number, rows: number, snap: boolean): T[] {
    const low = snap ? Math.floor : (value: number) => value,
        high = snap ? Math.ceil : (value: number) => value
    const x = within(low(row.x), columns),
        y = within(low(row.y), rows),
        w = within(high(row.x + row.w), columns) - x,
        h = within(high(row.y + row.h), rows) - y
    return w > 0 && h > 0 ? [{ ...row, x, y, w, h }] : []
}

/** Lê a resposta da IA para um ambiente aberto. Em exterior, salas e portas são descartadas. */
export function readOpenPlan(json: unknown, environment: Environment, columns: number, rows: number): Layout {
    const raw = environment === "mixed" ? mixedAnswer.parse(json) : { ...outdoorAnswer.parse(json), rooms: [], openings: [] }
    return layout.parse({
        environment,
        rooms: raw.rooms.slice(0, LIMITS.rooms),
        openings: raw.openings.slice(0, LIMITS.openings),
        lights: raw.lights
            .flatMap((row) => light.safeParse(row).data ?? [])
            .filter(({ x, y }) => x >= 0 && y >= 0 && x <= columns && y <= rows)
            .slice(0, LIMITS.lights),
        paths: raw.paths.slice(0, LIMITS.paths).map((row) => ({
            ...row,
            width: Math.min(120, Math.max(1, row.width)),
            points: row.points.slice(0, LIMITS.points).map((p) => ({ x: within(p.x, columns), y: within(p.y, rows) })),
        })),
        features: raw.features.flatMap((row) => clip(row, columns, rows, false)).slice(0, LIMITS.features),
        solids: raw.solids.flatMap((row) => clip(row, columns, rows, true)).slice(0, LIMITS.solids),
    } satisfies Record<keyof Layout, unknown>)
}

const NEAR = 1e-6
/** O trecho reto do caminho, sem arredondar as pontas, passa por dentro da célula? Eixos separadores. */
function segmentCovers(a: Point, b: Point, half: number, x: number, y: number) {
    const size = Math.hypot(b.x - a.x, b.y - a.y)
    if (size < NEAR) return false
    const u = { x: (b.x - a.x) / size, y: (b.y - a.y) / size },
        c = { x: x + 0.5 - (a.x + b.x) / 2, y: y + 0.5 - (a.y + b.y) / 2 },
        spread = (Math.abs(u.x) + Math.abs(u.y)) / 2
    return (
        Math.abs(c.x * u.x + c.y * u.y) < size / 2 + spread - NEAR &&
        Math.abs(c.y * u.x - c.x * u.y) < half + spread - NEAR &&
        Math.abs(c.x) < (size * Math.abs(u.x)) / 2 + half * Math.abs(u.y) + 0.5 - NEAR &&
        Math.abs(c.y) < (size * Math.abs(u.y)) / 2 + half * Math.abs(u.x) + 0.5 - NEAR
    )
}
const cornerCovers = (p: Point, half: number, x: number, y: number) => Math.hypot(p.x - Math.min(x + 1, Math.max(x, p.x)), p.y - Math.min(y + 1, Math.max(y, p.y))) < half - NEAR
export const onPath = ({ points, width }: NonNullable<Layout["paths"]>[number], x: number, y: number) =>
    points.some((p, i) => (i > 0 && segmentCovers(points[i - 1], p, width / 2, x, y)) || (i > 0 && i < points.length - 1 && cornerCovers(p, width / 2, x, y)))

/**
 * O que há em cada célula. A sala vale mais que o sólido, e um caminho sempre abre passagem pelos sólidos. `null` quando as
 * salas se sobrepõem ou saem do mapa.
 */
export function occupancy(plan: Layout, columns: number, rows: number) {
    const cells = new Map<number, number>(),
        key = (x: number, y: number) => y * 256 + x
    for (const [i, room] of plan.rooms.entries()) {
        if (room.x + room.w > columns || room.y + room.h > rows) return null
        for (let y = room.y; y < room.y + room.h; y++)
            for (let x = room.x; x < room.x + room.w; x++) {
                if (cells.has(key(x, y))) return null
                cells.set(key(x, y), i)
            }
    }
    for (const solid of plan.solids ?? [])
        for (let y = solid.y; y < Math.min(rows, solid.y + solid.h); y++)
            for (let x = solid.x; x < Math.min(columns, solid.x + solid.w); x++) {
                if (cells.get(key(x, y)) === BUILT || (cells.get(key(x, y)) ?? TERRAIN) >= 0 || plan.paths?.some((path) => onPath(path, x, y))) continue
                cells.set(key(x, y), solid.kind === "rock" ? ROCK : BUILT)
            }
    return (x: number, y: number) => (x < 0 || y < 0 || x >= columns || y >= rows ? OUTSIDE : (cells.get(key(x, y)) ?? TERRAIN))
}
/** Entre estes dois lados há parede? A borda do mapa nunca é uma, nem o encontro de dois sólidos. */
export const separates = (a: number, b: number) => a !== b && a !== OUTSIDE && b !== OUTSIDE && (a >= TERRAIN || b >= TERRAIN)
