// Cópia de src/features/epics/telemetry/compare.ts do repositório nandobfer/opex, commit b6065a9c (OPE-294). Só os imports mudam: não edite aqui.
import { MIN_SAMPLE_COMPARE } from "./observability"
import { seriesKey, TELEMETRY_LIMITS, type DistributionMeasurement, type Measurement } from "./contract"
import { collapse, statsOfMeasurement, type CatalogDimension, type MeasureStats } from "./merge"

/** Comparação entre os valores de uma dimensão (ex.: dois motores), sempre com todo o resto igual (OPE-293). */

export interface ComparisonSide {
    value: string
    /** Medições da própria série neste lado. */
    sample: number
    stats: MeasureStats
}

export interface TestComparison {
    dimension: { id: string; label: string }
    operation: string
    metric: string
    kind: DistributionMeasurement["kind"]
    unit: DistributionMeasurement["unit"]
    /** Faixas dos dois lados: outras faixas da mesma medida formam outra comparação. */
    limits: number[]
    /** Demais dimensões, iguais nos dois lados. */
    context: Record<string, string>
    a: ComparisonSide
    b: ComparisonSide
}

export interface ComparisonResult {
    items: TestComparison[]
    /** Por que uma dimensão comparável ficou sem comparação. */
    gaps: string[]
}

const without = (dimensions: Record<string, string>, id: string) => Object.fromEntries(Object.entries(dimensions).filter(([key]) => key !== id))

/** Só os valores declarados como alternativa são lados. Sem declaração, qualquer valor é. */
export const isSide = ({ options }: Pick<CatalogDimension, "options">, value: string) => !options || options.some(({ id, side }) => id === value && side)
export const optionLabel = ({ options }: Pick<CatalogDimension, "options">, value: string) => options?.find(({ id }) => id === value)?.label ?? value

/** Séries iguais em tudo, menos no valor da dimensão. */
function groupBySide(series: readonly Measurement[], dimension: CatalogDimension): DistributionMeasurement[][] {
    const groups = new Map<string, DistributionMeasurement[]>()
    for (const item of series) {
        const value = item.dimensions[dimension.id]
        if (item.kind !== "distribution" || value === undefined || !isSide(dimension, value)) continue
        const key = seriesKey({ ...item, dimensions: without(item.dimensions, dimension.id) })
        groups.set(key, [...(groups.get(key) ?? []), item])
    }
    return [...groups.values()]
}

/**
 * Só distribuições se comparam: o contrato não diz quantas medições sustentam um total ou uma razão, e a amostra de outra métrica
 * da operação não vale para eles.
 */
export function compareSeries(series: readonly Measurement[], dimensions: readonly CatalogDimension[]): ComparisonResult {
    const items: TestComparison[] = []
    const gaps: string[] = []
    for (const dimension of dimensions.filter(({ comparable }) => comparable)) {
        const { id, label } = dimension
        const values = new Set<string>()
        const uncounted = new Map<string, Set<string>>()
        for (const item of series) {
            const value = item.dimensions[id]
            if (value === undefined || !isSide(dimension, value)) continue
            values.add(value)
            if (item.kind !== "distribution") uncounted.set(item.metric, (uncounted.get(item.metric) ?? new Set()).add(value))
        }
        const found: TestComparison[] = []
        for (const group of groupBySide(series, dimension)) {
            const sides = group.filter(({ count }) => count >= MIN_SAMPLE_COMPARE).sort((a, b) => (a.dimensions[id]! < b.dimensions[id]! ? -1 : 1))
            const side = (item: DistributionMeasurement): ComparisonSide => ({ value: item.dimensions[id]!, sample: item.count, stats: statsOfMeasurement(item) })
            for (const [index, first] of sides.entries()) {
                for (const second of sides.slice(index + 1)) {
                    const { operation, metric, kind, unit, limits } = first
                    found.push({ dimension: { id, label }, operation, metric, kind, unit, limits, context: without(first.dimensions, id), a: side(first), b: side(second) })
                }
            }
        }
        items.push(...found)
        const unsupported = [...uncounted].flatMap(([metric, sides]) => (sides.size > 1 ? [metric] : [])).sort()
        if (unsupported.length) gaps.push(`${label}: sem comparação de ${unsupported.join(", ")}. Totais e razões não informam quantas medições os sustentam; para comparar, a aplicação precisa enviar uma distribuição.`)
        if (found.length) continue
        if (values.size < 2) gaps.push(values.size ? `${label}: só há medições de "${optionLabel(dimension, [...values][0]!)}", sem outro lado para comparar.` : `${label}: nenhuma medição informou esta dimensão.`)
        else gaps.push(`${label}: nenhuma operação tem ${MIN_SAMPLE_COMPARE} medições em cada lado com as mesmas condições e faixas.`)
    }
    return { items: items.sort((x, y) => Math.min(y.a.sample, y.b.sample) - Math.min(x.a.sample, x.b.sample)), gaps }
}

/** Medidas (`operação|métrica`) que chegaram com mais de um conjunto de faixas: cada conjunto é lido e comparado sozinho. */
export function mixedLimits(series: readonly Measurement[]): Set<string> {
    const found = new Map<string, Set<string>>()
    for (const item of series) {
        if (item.kind !== "distribution") continue
        const key = `${item.operation}|${item.metric}`
        found.set(key, (found.get(key) ?? new Set()).add(item.limits.join()))
    }
    return new Set([...found].flatMap(([key, limits]) => (limits.size > 1 ? [key] : [])))
}

export const mixedLimitsGaps = (series: readonly Measurement[], labelOf: (operation: string) => string): string[] =>
    [...mixedLimits(series)].map((key) => {
        const [operation, metric] = key.split("|") as [string, string]
        return `${labelOf(operation)}: ${metric} chegou com faixas diferentes. Cada conjunto de faixas aparece e é comparado separado.`
    })

/** Uma comparação que ainda não tem medições suficientes nos dois lados. */
export interface MissingPair {
    dimension: { id: string; label: string }
    operation: string
    metric: string
    unit: DistributionMeasurement["unit"]
    limits: number[]
    context: Record<string, string>
    sides: { value: string; sample: number }[]
}

/** Os pares mais próximos de poder ser comparados, com quanto falta em cada lado. O contexto só repete condições já medidas. */
export function missingPairs(series: readonly Measurement[], dimensions: readonly CatalogDimension[], limit = 10): MissingPair[] {
    const pairs = dimensions.filter(({ comparable }) => comparable).flatMap((dimension) => {
        const { id, label } = dimension
        const values = dimension.options ? dimension.options.filter(({ side }) => side).map((option) => option.id) : [...dimension.values].sort()
        return groupBySide(series, dimension).flatMap((group): MissingPair[] => {
            const [first] = group
            const samples = values.map((value) => ({ value, sample: group.find((item) => item.dimensions[id] === value)?.count ?? 0 }))
            return samples.flatMap((a, index) =>
                samples.slice(index + 1).flatMap((b) => {
                    const [least, most] = [Math.min(a.sample, b.sample), Math.max(a.sample, b.sample)]
                    if (least >= MIN_SAMPLE_COMPARE || most === 0) return []
                    return [{ dimension: { id, label }, operation: first!.operation, metric: first!.metric, unit: first!.unit, limits: first!.limits, context: without(first!.dimensions, id), sides: [a, b] }]
                }),
            )
        })
    })
    const missing = ({ sides }: MissingPair) => sides.reduce((total, { sample }) => total + Math.max(0, MIN_SAMPLE_COMPARE - sample), 0)
    const total = ({ sides }: MissingPair) => sides.reduce((sum, { sample }) => sum + sample, 0)
    return pairs.sort((a, b) => missing(a) - missing(b) || total(b) - total(a)).slice(0, limit)
}

export interface TimeSpent {
    operation: string
    metric: string
    /** Valor da dimensão que separa os lados; `null` = sem dimensão comparável. */
    side: string | null
    totalMs: number
    count: number
}

/** Tempo acumulado de cada etapa por lado, da mais demorada para a menos. Etapas aninhadas não se somam. */
export function timeSpent(series: readonly Measurement[], dimensions: readonly CatalogDimension[], limit: number = TELEMETRY_LIMITS.operations): TimeSpent[] {
    const by = dimensions.find(({ comparable }) => comparable)?.id
    const timed = series.filter((item) => item.kind === "distribution" && item.unit === "ms")
    const totals = new Map<string, TimeSpent>()
    for (const item of collapse(timed, (id) => id === by)) {
        if (item.kind !== "distribution") continue
        const side = by ? (item.dimensions[by] ?? null) : null
        const key = JSON.stringify([item.operation, item.metric, side])
        // Faixas diferentes são séries diferentes, mas o tempo delas se soma.
        const current = totals.get(key) ?? { operation: item.operation, metric: item.metric, side, totalMs: 0, count: 0 }
        totals.set(key, { ...current, totalMs: current.totalMs + item.sum, count: current.count + item.count })
    }
    return [...totals.values()].sort((a, b) => b.totalMs - a.totalMs).slice(0, limit)
}
