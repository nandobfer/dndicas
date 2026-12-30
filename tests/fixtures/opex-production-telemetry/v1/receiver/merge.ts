// Cópia de src/features/epics/telemetry/merge.ts do repositório nandobfer/opex, commit b6065a9c (OPE-294). Só os imports mudam: não edite aqui.
import { MIN_SAMPLE_P50, MIN_SAMPLE_P95 } from "./observability"
import { bucketQuantile } from "./observability"
import { BatchRefused, hourOf, seriesKey, TELEMETRY_LIMITS, type DimensionOption, type DistributionMeasurement, type Measurement, type ReceivedBatch, type TelemetryBatch } from "./contract"

/** Soma dos agregados recebidos (OPE-293, OPE-294). Contagens e faixas se somam; percentis e razões saem só do total somado. */

export interface CatalogDimension {
    id: string
    label: string
    comparable: boolean
    /** Valores já medidos. */
    values: string[]
    /** Valores declarados pela aplicação; ausente = todo valor medido é um lado da comparação. */
    options?: DimensionOption[]
}

export interface TelemetryCatalog {
    operations: TelemetryBatch["operations"]
    dimensions: CatalogDimension[]
}

export const EMPTY_CATALOG: TelemetryCatalog = { operations: [], dimensions: [] }

/** Junta os valores declarados: a primeira definição de cada um vale. `null` = nada novo. */
function extendOptions(known: readonly DimensionOption[] | undefined, declared: readonly DimensionOption[] | undefined): DimensionOption[] | null {
    const fresh = (declared ?? []).filter(({ id }) => !known?.some((item) => item.id === id))
    return fresh.length ? [...(known ?? []), ...fresh] : null
}

/** Nomes da publicação (ou versão) depois deste lote; a primeira definição de cada um vale até o fim dela. `null` = nada novo. */
export function extendCatalog(catalog: TelemetryCatalog, batch: Pick<ReceivedBatch, "operations" | "dimensions" | "measurements">, owner = "publicação"): TelemetryCatalog | null {
    const known = new Set(catalog.operations.map(({ id }) => id))
    const operations = [...catalog.operations, ...batch.operations.filter(({ id }) => !known.has(id))]
    if (operations.length > TELEMETRY_LIMITS.operations) throw new BatchRefused("CARDINALITY_EXCEEDED", [{ path: "operations", message: `Máximo de ${TELEMETRY_LIMITS.operations} operações por ${owner}` }])
    const dimensions = new Map(catalog.dimensions.map((item) => [item.id, item]))
    for (const { id, label, comparable } of batch.dimensions) if (!dimensions.has(id)) dimensions.set(id, { id, label, comparable, values: [] })
    if (dimensions.size > TELEMETRY_LIMITS.dimensions) throw new BatchRefused("CARDINALITY_EXCEEDED", [{ path: "dimensions", message: `Máximo de ${TELEMETRY_LIMITS.dimensions} dimensões por ${owner}` }])
    let changed = operations.length > catalog.operations.length || dimensions.size > catalog.dimensions.length
    for (const [index, { id, values }] of batch.dimensions.entries()) {
        const dimension = dimensions.get(id)!
        const options = extendOptions(dimension.options, values)
        if (!options) continue
        if (options.length > TELEMETRY_LIMITS.valuesPerDimension) throw new BatchRefused("CARDINALITY_EXCEEDED", [{ path: `dimensions.${index}.values`, message: `Máximo de ${TELEMETRY_LIMITS.valuesPerDimension} valores por dimensão` }])
        dimensions.set(id, { ...dimension, options })
        changed = true
    }
    for (const [index, measurement] of batch.measurements.entries()) {
        for (const [id, value] of Object.entries(measurement.dimensions)) {
            const dimension = dimensions.get(id)
            if (!dimension || dimension.values.includes(value)) continue
            if (dimension.values.length >= TELEMETRY_LIMITS.valuesPerDimension) throw new BatchRefused("CARDINALITY_EXCEEDED", [{ path: `measurements.${index}.dimensions.${id}`, message: `Máximo de ${TELEMETRY_LIMITS.valuesPerDimension} valores por dimensão` }])
            dimensions.set(id, { ...dimension, values: [...dimension.values, value] })
            changed = true
        }
    }
    return changed ? { operations, dimensions: [...dimensions.values()] } : null
}

function addDistribution(a: DistributionMeasurement, b: DistributionMeasurement): DistributionMeasurement {
    const { outcomes: first, ...rest } = a
    const { outcomes: second } = b
    return {
        ...rest,
        count: a.count + b.count,
        sum: a.sum + b.sum,
        min: Math.min(a.min, b.min),
        max: Math.max(a.max, b.max),
        buckets: a.buckets.map((value, index) => value + (b.buckets[index] ?? 0)),
        // Resultado informado só em parte das medições não dá uma taxa.
        ...(first && second ? { outcomes: { ok: first.ok + second.ok, error: first.error + second.error, cancelled: first.cancelled + second.cancelled } } : {}),
    }
}

/** Soma duas medições da mesma série (mesmo tipo, unidade e faixas). */
export function addMeasurement(a: Measurement, b: Measurement): Measurement {
    if (a.kind === "distribution" && b.kind === "distribution") return addDistribution(a, b)
    if (a.kind === "total" && b.kind === "total") return { ...a, total: a.total + b.total }
    if (a.kind === "ratio" && b.kind === "ratio") return { ...a, numerator: a.numerator + b.numerator, denominator: a.denominator + b.denominator }
    throw new Error("Séries de tipos diferentes não se somam")
}

export function mergeSeries(...groups: readonly (readonly Measurement[])[]): Measurement[] {
    const series = new Map<string, Measurement>()
    for (const item of groups.flat()) {
        const key = seriesKey(item)
        const current = series.get(key)
        series.set(key, current ? addMeasurement(current, item) : item)
    }
    return [...series.values()]
}

/** Soma por cima das dimensões que `keep` não mantém. */
export const collapse = (series: readonly Measurement[], keep: (dimension: string) => boolean = () => false): Measurement[] =>
    mergeSeries(series.map((item) => ({ ...item, dimensions: Object.fromEntries(Object.entries(item.dimensions).filter(([id]) => keep(id))) })))

export interface MeasureStats {
    /** Medições que sustentam o valor; `null` = o tipo não informa quantas foram. */
    count: number | null
    /** Média, total ou razão; `null` = razão sem denominador. */
    value: number | null
    min: number | null
    max: number | null
    p50: { value: number; above: boolean } | null
    p95: { value: number; above: boolean } | null
    /** Falhas sobre concluídas + falhas; `null` sem resultado informado. */
    errorRate: number | null
    attempts: number
}

export function statsOfMeasurement(item: Measurement): MeasureStats {
    const none = { count: null, min: null, max: null, p50: null, p95: null, errorRate: null, attempts: 0 }
    if (item.kind === "total") return { ...none, value: item.total }
    if (item.kind === "ratio") return { ...none, value: item.denominator > 0 ? item.numerator / item.denominator : null }
    const attempts = item.outcomes ? item.outcomes.ok + item.outcomes.error : 0
    return {
        count: item.count,
        value: item.sum / item.count,
        min: item.min,
        max: item.max,
        p50: bucketQuantile(item.buckets, item.limits, 0.5, MIN_SAMPLE_P50),
        p95: bucketQuantile(item.buckets, item.limits, 0.95, MIN_SAMPLE_P95),
        errorRate: attempts > 0 ? item.outcomes!.error / attempts : null,
        attempts,
    }
}

/** Um lote aceito, sem as medições: é o que comprova a coleta e identifica o reenvio. */
export interface BatchReceipt {
    id: string
    hash: string
    emitter: string
    sequence: number
    from: Date
    to: Date
    at: Date
    received: number
    discarded: TelemetryBatch["collection"]["discarded"]
    sampling: number
}

export interface LossSummary {
    /** Medições que a aplicação recebeu. */
    received: number
    discarded: TelemetryBatch["collection"]["discarded"]
    /** Lotes que faltam na sequência dos emissores, todos dentro da leitura. */
    missingBatches: number
    /** Lotes que faltam num salto que atravessa o começo da leitura: não dá para dizer se são dela. */
    unplacedBatches: number
    /** Dos `unplacedBatches`, quantos seriam no mínimo da leitura se a coleta não parou no salto. Orienta quem lê, mas não comprova perda. */
    unplacedWithin: number
    /** Menor fração medida; `null` sem lotes. */
    sampling: number | null
}

/** Até onde vai, no máximo, a janela que começa em `from`: ela não atravessa a hora cheia. */
const longestWindow = (from: number) => Math.min(from + TELEMETRY_LIMITS.windowMs, Number(hourOf(from)) + 3_600_000)

/** O menor número de janelas contínuas que cobre o trecho. */
function fewestWindows(from: number, to: number): number {
    let count = 0
    for (let at = from; at < to; at = longestWindow(at)) count += 1
    return count
}

/**
 * Dos lotes de um salto que atravessa `since`, quantos começaram no mínimo a partir dele, se as janelas foram contínuas: a última que
 * começa antes de `since` tem um fim máximo, e o resto até `closedAt` só pode ser de lotes do período. `openedAt` é o fim do lote anterior;
 * `null` = o emissor começou em algum momento do salto. Se os lotes que faltam não cobrem o salto, a coleta parou nele e não há mínimo.
 * A continuidade não se comprova pelos lotes recebidos: uma pausa depois de lotes curtos deixa o mesmo salto.
 */
function withinIfContinuous(missing: number, openedAt: number | null, since: number, closedAt: number): number {
    if (openedAt !== null && fewestWindows(openedAt, closedAt) > missing) return 0
    return Math.min(missing, fewestWindows(longestWindow(since - 1), closedAt))
}

/**
 * Lotes que faltam entre os recebidos. Um salto recente ainda pode se completar com um reenvio. O que falta foi medido entre o fim do
 * lote anterior (ou `born`, sem anterior) e o começo do lote que fecha o salto: se isso termina até `since`, é de antes da leitura; se
 * começa antes e termina depois, os lotes ficam sem lugar, e nenhum conta como perda da leitura.
 */
function missingOf(batches: readonly BatchReceipt[], now: number, born: number | null, since: number): Pick<LossSummary, "missingBatches" | "unplacedBatches" | "unplacedWithin"> {
    const emitters = new Map<string, BatchReceipt[]>()
    for (const item of batches) emitters.set(item.emitter, [...(emitters.get(item.emitter) ?? []), item])
    const missing = { missingBatches: 0, unplacedBatches: 0, unplacedWithin: 0 }
    for (const list of emitters.values()) {
        const sorted = list.sort((a, b) => a.sequence - b.sequence)
        let previous = born === null ? sorted[0]!.sequence - 1 : 0
        let previousEnd = born ?? since
        for (const { sequence, from, to, at } of sorted) {
            const lost = sequence - previous - 1
            if (lost > 0 && Number(from) > since && now - Number(at) > TELEMETRY_LIMITS.reorderMs) {
                if (previousEnd >= since) missing.missingBatches += lost
                else {
                    missing.unplacedBatches += lost
                    missing.unplacedWithin += withinIfContinuous(lost, previous === 0 ? null : previousEnd, since, Number(from))
                }
            }
            previous = sequence
            previousEnd = Number(to)
        }
    }
    return missing
}

/**
 * `born`: quando a publicação começou, se a leitura alcança o começo dela e a sequência de cada emissor parte de 1; `null` se não alcança.
 * `seen` inclui os lotes que chegaram e ficaram fora da leitura, que começa em `since`.
 */
export function lossesOf(batches: readonly BatchReceipt[], now: number, born: number | null = Number.NEGATIVE_INFINITY, seen = batches, since = Number.NEGATIVE_INFINITY): LossSummary {
    const total = (pick: (item: BatchReceipt) => number) => batches.reduce((sum, item) => sum + pick(item), 0)
    return {
        received: total((item) => item.received),
        discarded: { invalid: total((item) => item.discarded.invalid), limit: total((item) => item.discarded.limit), expired: total((item) => item.discarded.expired), transport: total((item) => item.discarded.transport) },
        ...missingOf(seen, now, born, since),
        sampling: batches.length ? Math.min(...batches.map((item) => item.sampling)) : null,
    }
}

export const discardedCount = ({ discarded }: Pick<LossSummary, "discarded">) => discarded.invalid + discarded.limit + discarded.expired + discarded.transport
export const hasLosses = (losses: LossSummary) => losses.missingBatches > 0 || discardedCount(losses) > 0

export interface CoverageSummary {
    /** 0 a 1; `null` = o período ainda é curto demais para medir. */
    ratio: number | null
    /** Trechos sem coleta com mais de uma janela, em ordem. */
    holes: { from: string; to: string }[]
}

/** Quanto do período teve coleta, com ou sem uso: a união das janelas recebidas. */
export function coverageOf(windows: readonly { from: Date; to: Date }[], from: number, to: number): CoverageSummary {
    if (to <= from) return { ratio: null, holes: [] }
    const holes: { from: string; to: string }[] = []
    let covered = 0
    let cursor = from
    const hole = (until: number) => {
        if (until - cursor > TELEMETRY_LIMITS.windowMs) holes.push({ from: new Date(cursor).toISOString(), to: new Date(until).toISOString() })
    }
    for (const window of [...windows].sort((a, b) => Number(a.from) - Number(b.from))) {
        const [start, end] = [Math.max(from, Number(window.from)), Math.min(to, Number(window.to))]
        if (end <= cursor) continue
        if (start > cursor) hole(start)
        covered += end - Math.max(start, cursor)
        cursor = end
    }
    hole(to)
    return { ratio: covered / (to - from), holes }
}

/** Último instante em que já era possível ter recebido dados: o envio em curso ainda não conta como falta. */
export const collectionEnd = (windows: readonly { to: Date }[], until: number, graceMs: number): number => Math.max(until - graceMs, Math.min(until, windows.reduce((last, item) => Math.max(last, Number(item.to)), 0)))
