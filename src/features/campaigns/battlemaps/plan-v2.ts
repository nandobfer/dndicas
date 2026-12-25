import { z } from "zod"
import { environment, isOpen, type Environment } from "./environment"
import { ACCESS_KINDS, FEATURE_KINDS, PlanError, problemsOf, SOLID_KINDS } from "./problems"
import type { Layout } from "./schema"

/**
 * Planta por contornos (DND-158). As medidas são em células, com decimais: a grade é escala, não molde. As plantas anteriores
 * (`Layout`, por retângulos) seguem no próprio formato, sem migração.
 */
export const LIMITS = { floors: 60, solids: 80, features: 120, accesses: 60, barriers: 30, paths: 30, lights: 100, points: 60 } as const
const label = z.string().trim().min(1).transform((value) => value.slice(0, 120)),
    /** Fora do mapa a forma é recortada; o teto só barra absurdos. */
    free = z.number().min(-240).max(360),
    extent = z.number().positive().max(240),
    point = z.object({ x: free, y: free })
const polygon = z.object({ shape: z.literal("polygon"), points: z.array(point).min(3).max(LIMITS.points), curve: z.boolean().optional() }),
    ellipse = z.object({ shape: z.literal("ellipse"), x: free, y: free, rx: extent, ry: extent }),
    rect = z.object({ shape: z.literal("rect"), x: free, y: free, w: extent, h: extent }),
    tunnel = z.object({ shape: z.literal("tunnel"), points: z.array(point).min(2).max(LIMITS.points), width: extent, curve: z.boolean().optional() }),
    line = z.object({ shape: z.literal("line"), points: z.array(point).min(2).max(LIMITS.points), curve: z.boolean().optional() })
const shaped = <T extends z.ZodRawShape>(extra: T) => z.discriminatedUnion("shape", [polygon.extend(extra), ellipse.extend(extra), rect.extend(extra), tunnel.extend(extra)])

const floor = shaped({ name: label.catch("Ambiente"), group: label.optional(), natural: z.boolean().optional() })
/** `seeThrough` só vale em `building`: construção vista pelo telhado, que barra a passagem sem tapar a visão (DND-162). */
const solid = shaped({ name: label.catch("Bloqueio"), kind: z.enum(SOLID_KINDS), seeThrough: z.boolean().optional().catch(undefined) })
const feature = shaped({ name: label.catch("Elemento"), kind: z.enum(FEATURE_KINDS) })
const access = z.object({ name: label.optional().catch(undefined), kind: z.enum(ACCESS_KINDS), x: free, y: free, width: z.number().positive().max(120).default(1) })
const barrierFields = { name: label.catch("Barreira"), blocks: z.boolean() }
const barrier = z.discriminatedUnion("shape", [polygon.extend(barrierFields), ellipse.extend(barrierFields), rect.extend(barrierFields), tunnel.extend(barrierFields), line.extend(barrierFields)])
const path = z.object({ name: label.catch("Caminho"), width: extent, points: z.array(point).min(2).max(LIMITS.points) })
const light = z.object({ x: z.number(), y: z.number(), range: z.number().positive().max(10000), description: label })

const plan = z.object({
    version: z.literal(2),
    environment,
    floors: z.array(floor).max(LIMITS.floors),
    solids: z.array(solid).max(LIMITS.solids),
    features: z.array(feature).max(LIMITS.features),
    accesses: z.array(access).max(LIMITS.accesses),
    barriers: z.array(barrier).max(LIMITS.barriers),
    paths: z.array(path).max(LIMITS.paths),
    lights: z.array(light).max(LIMITS.lights),
})
/** `rooms` e `openings` seguem vazios: a versão anterior do app abre o rascunho sem quebrar. */
export type FreePlan = z.infer<typeof plan> & { rooms: []; openings: [] }
export type Plan = Layout | FreePlan
export type Outline = z.infer<typeof polygon> | z.infer<typeof ellipse> | z.infer<typeof rect> | z.infer<typeof tunnel> | z.infer<typeof line>
export type Access = FreePlan["accesses"][number]
export const isFree = (value: Plan | undefined): value is FreePlan => !!value && "version" in value && value.version === 2

const NUMBERS = new Set(["x", "y", "w", "h", "rx", "ry", "width", "range"]),
    CHOICES = new Set(["shape", "kind"]),
    FLAGS = new Set(["curve", "natural", "blocks", "seeThrough"])
const NUMERIC = /^\s*-?\d+(?:[.,]\d+)?\s*$/
/** Só variações de escrita com um único sentido possível: número e sim/não em texto, maiúsculas e campo nulo. */
export function tidy(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(tidy)
    if (!value || typeof value !== "object") return value
    return Object.fromEntries(
        Object.entries(value).flatMap(([key, item]): [string, unknown][] => {
            if (item === null) return []
            if (typeof item !== "string") return [[key, tidy(item)]]
            if (NUMBERS.has(key) && NUMERIC.test(item)) return [[key, Number(item.replace(",", "."))]]
            if (CHOICES.has(key)) return [[key, item.trim().toLowerCase()]]
            if (FLAGS.has(key) && /^(true|false)$/i.test(item.trim())) return [[key, item.trim().toLowerCase() === "true"]]
            return [[key, item]]
        }),
    )
}

const same = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.abs(a.x - b.x) < 1e-3 && Math.abs(a.y - b.y) < 1e-3
/** Pontos seguidos iguais saem; no contorno fechado, também o último que repete o primeiro. */
function distinct<T extends { x: number; y: number }>(points: T[], closed: boolean) {
    const rows = points.filter((p, i) => !i || !same(p, points[i - 1]!))
    while (closed && rows.length > 1 && same(rows[0]!, rows.at(-1)!)) rows.pop()
    return rows
}
const SLACK = 0.5
/** Até meia célula para fora volta à borda. Mais que isso é erro de medida, não sobra. */
const settle = (value: number, max: number) => (value < 0 && value >= -SLACK ? 0 : value > max && value <= max + SLACK ? max : value)
function fit<T extends Outline>(row: T, columns: number, rows: number): T {
    const at = ({ x, y }: { x: number; y: number }) => ({ x: settle(x, columns), y: settle(y, rows) })
    if ("points" in row) return { ...row, points: distinct(row.points.map(at), row.shape === "polygon") }
    if (row.shape !== "rect") return row
    const { x, y } = at(row),
        end = at({ x: row.x + row.w, y: row.y + row.h })
    return { ...row, x, y, w: end.x - x, h: end.y - y }
}

/** Em lugar aberto, uma construção é vista pelo telhado, a não ser que a IA diga o contrário. Nos outros casos o campo não existe. */
function roofed<T extends FreePlan["solids"][number]>({ seeThrough, ...row }: T, chosen: Environment) {
    return row.kind === "building" && isOpen(chosen) ? { ...row, seeThrough: seeThrough ?? true } : row
}

/** Sem estas listas, um objeto de erro passaria por um lugar vazio. As demais, quando faltam, só não existem. */
const REQUIRED: Record<Environment, readonly (keyof z.infer<typeof plan>)[]> = {
    outdoor: ["solids", "features", "paths"],
    mixed: ["floors", "accesses", "solids", "features", "paths"],
    indoor: ["floors", "accesses"],
    underground: ["floors", "accesses"],
}
const LISTS = ["floors", "solids", "features", "accesses", "barriers", "paths", "lights"] as const

/** Lê a resposta da IA. Lança `PlanError` com os campos reprovados, sem nada do que foi recebido. */
export function readPlan(json: unknown, chosen: Environment, columns: number, rows: number): FreePlan {
    const raw = tidy(json)
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new PlanError([{ phase: "format", path: "", reason: "type" }])
    const input = raw as Record<string, unknown>
    const lists = Object.fromEntries(LISTS.map((key) => [key, input[key] ?? (REQUIRED[chosen].includes(key) ? undefined : [])])) as Record<(typeof LISTS)[number], unknown>
    // Em terreno aberto não há piso delimitado; uma luz sem sentido não invalida a planta.
    if (chosen === "outdoor") lists.floors = []
    if (Array.isArray(lists.lights)) lists.lights = lists.lights.filter((row) => light.safeParse(row).success).slice(0, LIMITS.lights)
    const parsed = plan.safeParse({ version: 2, environment: chosen, ...lists }, { reportInput: true })
    if (!parsed.success) throw new PlanError(problemsOf(parsed.error))
    const answer = parsed.data
    const inside = ({ x, y }: { x: number; y: number }) => x >= 0 && y >= 0 && x <= columns && y <= rows
    const result: FreePlan = {
        ...answer,
        floors: answer.floors.map((row) => fit(row, columns, rows)),
        solids: answer.solids.map((row) => roofed(fit(row, columns, rows), chosen) as typeof row),
        features: answer.features.map((row) => fit(row, columns, rows)),
        barriers: answer.barriers.map((row) => fit(row, columns, rows)),
        accesses: answer.accesses.map((row) => ({ ...row, x: settle(row.x, columns), y: settle(row.y, rows), width: Math.max(1, row.width) })),
        // Um caminho que segue para fora do mapa é natural: o desenho para na borda.
        paths: answer.paths.map((row) => ({ ...row, width: Math.max(1, row.width), points: distinct(row.points, false) })).filter((row) => row.points.length > 1),
        lights: answer.lights.filter(inside),
        rooms: [],
        openings: [],
    }
    const problems = [
        ...result.floors.flatMap((row, i) => (within(row, columns, rows) ? [] : [{ phase: "geometry", path: `floors[${i}]`, reason: "range" } as const])),
        ...result.accesses.flatMap((row, i) => (inside(row) ? [] : [{ phase: "geometry", path: `accesses[${i}]`, reason: "range" } as const])),
        ...(["floors", "solids", "features", "barriers"] as const).flatMap((list) =>
            result[list].flatMap((row, i) => (degenerate(row) ? [{ phase: "geometry", path: `${list}[${i}].points`, reason: "few" } as const] : [])),
        ),
        ...(!isOpen(chosen) && !result.floors.length ? [{ phase: "geometry", path: "floors", reason: "empty" } as const] : []),
    ]
    if (problems.length) throw new PlanError(problems)
    return result
}
const degenerate = (row: Outline) => ("points" in row ? row.points.length < (row.shape === "polygon" ? 3 : 2) : row.shape === "rect" && (row.w <= 0 || row.h <= 0))
/** O piso cabe no mapa, com a mesma folga de meia célula das bordas. */
function within(row: Outline, columns: number, rows: number) {
    const ok = (x: number, y: number) => x >= -SLACK && y >= -SLACK && x <= columns + SLACK && y <= rows + SLACK
    if ("points" in row) return row.points.every(({ x, y }) => ok(x, y))
    return row.shape === "rect" ? ok(row.x, row.y) && ok(row.x + row.w, row.y + row.h) : ok(row.x - row.rx, row.y - row.ry) && ok(row.x + row.rx, row.y + row.ry)
}
