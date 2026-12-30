// Cópia de src/features/epics/telemetry/contract.ts do repositório nandobfer/opex, commit b6065a9c (OPE-294). Só os imports mudam: não edite aqui.
import { z } from "zod"

/**
 * Contrato `opex.test-telemetry` v1 (OPE-293), ver `aicontext/modules/epic-test-telemetry.md`: agregados que o servidor de uma
 * aplicação em ambiente de teste envia ao Opex. Os exemplos de `__tests__/fixtures/test-telemetry/v1` são os mesmos nas duas pontas.
 */

export const TEST_TELEMETRY_SCHEMA = "opex.test-telemetry"
export const TEST_TELEMETRY_VERSION = 1
export const TEST_TELEMETRY_PATH = "/api/v1/test-telemetry/batches"

/** Nomes entregues no `.env` do ambiente e reservados na tela de variáveis. */
export const TELEMETRY_ENV_PREFIX = "OPEX_TELEMETRY_"
export const TELEMETRY_ENV = { url: "OPEX_TELEMETRY_URL", token: "OPEX_TELEMETRY_TOKEN", version: "OPEX_TELEMETRY_VERSION" } as const

export const TELEMETRY_LIMITS = {
    bodyBytes: 256 * 1024,
    measurements: 200,
    seriesPerHour: 500,
    operations: 200,
    dimensionsPerMeasurement: 6,
    dimensions: 8,
    valuesPerDimension: 20,
    bucketLimits: 24,
    batchesPerHour: 240,
    windowMs: 5 * 60_000,
    windowAgeMs: 24 * 3_600_000,
    windowAheadMs: 60_000,
    /** Um salto de sequência só conta como perda depois da maior espera de reenvio. */
    reorderMs: 10 * 60_000,
    details: 10,
} as const

/** Retenção dos resumos e das publicações encerradas, e validade da credencial. */
export const TELEMETRY_RETENTION_DAYS = 60
export const TELEMETRY_RETENTION_MS = TELEMETRY_RETENTION_DAYS * 86_400_000

export const TELEMETRY_ERRORS = {
    INVALID_JSON: { status: 400, message: "O corpo não é um JSON válido" },
    UNAUTHENTICATED: { status: 401, message: "Credencial inválida, vencida ou revogada" },
    SERVER_ONLY: { status: 403, message: "O envio é só entre servidores: a chamada saiu de um navegador" },
    PUBLICATION_PENDING: { status: 409, message: "A versão ainda não passou no teste de saúde: reenvie depois" },
    BATCH_CONFLICT: { status: 409, message: "Este identificador de lote já foi usado com outro conteúdo" },
    PUBLICATION_ENDED: { status: 410, message: "A versão foi substituída ou encerrada" },
    PAYLOAD_TOO_LARGE: { status: 413, message: "O lote passa de 256 KB" },
    UNSUPPORTED_MEDIA_TYPE: { status: 415, message: "Envie application/json, sem compactação" },
    UNSUPPORTED_VERSION: { status: 422, message: "Versão do contrato não aceita" },
    INVALID_BATCH: { status: 422, message: "O lote não segue o contrato" },
    WINDOW_INVALID: { status: 422, message: "A janela do lote não é aceita" },
    CARDINALITY_EXCEEDED: { status: 422, message: "O lote passa do limite de séries, operações ou dimensões da publicação" },
    RATE_LIMITED: { status: 429, message: "Limite de lotes por hora atingido" },
    STORAGE_UNAVAILABLE: { status: 503, message: "O Opex não conseguiu gravar o lote: reenvie o mesmo" },
} as const satisfies Record<string, { status: number; message: string }>
export type TelemetryErrorCode = keyof typeof TELEMETRY_ERRORS

/** Recusas que só existem na telemetria de produção (OPE-294), ver `@/features/production-telemetry/contract`. */
export const RELEASE_ERRORS = {
    RELEASE_PENDING: { status: 409, message: "O deploy deste commit ainda não foi comprovado: reenvie depois" },
    RELEASE_ENDED: { status: 410, message: "A janela está fora do período em que esta versão esteve no ar" },
} as const satisfies Record<string, { status: number; message: string }>
export type RefusalCode = TelemetryErrorCode | keyof typeof RELEASE_ERRORS

const REFUSALS: Record<RefusalCode, { status: number; message: string }> = { ...TELEMETRY_ERRORS, ...RELEASE_ERRORS }

export interface TelemetryIssue {
    path: string
    message: string
}

/** Recusa de um lote. `details` leva só caminhos e mensagens, nunca o valor recebido. */
export class BatchRefused extends Error {
    constructor(
        readonly code: RefusalCode,
        readonly details: TelemetryIssue[] = [],
        readonly retryAfterSeconds: number | null = null,
    ) {
        super(REFUSALS[code].message)
    }

    get status(): number {
        return REFUSALS[this.code].status
    }
}

export const identifier = z.string("Informe um identificador").regex(/^[a-z0-9][a-z0-9_-]{0,39}$/, "Use minúsculas, números, _ e -, até 40 caracteres")
const operationId = z.string("Informe a operação").regex(/^[a-z0-9][a-z0-9_.-]{0,79}$/, "Use minúsculas, números, ponto, _ e -, até 80 caracteres")
export const label = z.string("Informe o nome").min(1, "Informe o nome").max(60, "Máximo de 60 caracteres").refine((value) => value === value.trim() && !/\p{C}|\p{Zl}|\p{Zp}/u.test(value), "Use uma linha, sem espaços nas pontas")
const MAX_VALUE = Number.MAX_SAFE_INTEGER
const amount = z.number("Informe um número").min(0, "Não pode ser negativo").max(MAX_VALUE, "Valor grande demais")
const whole = z.int("Informe um número inteiro").min(0, "Não pode ser negativo")
const instant = z.iso.datetime("Use uma data ISO 8601 em UTC")

const shared = {
    operation: operationId,
    metric: identifier,
    dimensions: z.record(identifier, identifier, "Informe as dimensões"),
}

const distributionSchema = z.strictObject({
    ...shared,
    kind: z.literal("distribution"),
    unit: z.enum(["ms", "bytes", "count"], "Unidade não aceita para distribution"),
    count: z.int("Informe um número inteiro").min(1, "Precisa ser ao menos 1"),
    sum: amount,
    min: amount,
    max: amount,
    limits: z.array(amount, "Informe os limites das faixas").min(1, "Informe ao menos um limite").max(TELEMETRY_LIMITS.bucketLimits, `Máximo de ${TELEMETRY_LIMITS.bucketLimits} limites`),
    buckets: z.array(whole, "Informe a contagem das faixas"),
    outcomes: z.strictObject({ ok: whole, error: whole, cancelled: whole }).optional(),
})
const totalSchema = z.strictObject({ ...shared, kind: z.literal("total"), unit: z.enum(["count", "ms", "bytes"], "Unidade não aceita para total"), total: amount })
const ratioSchema = z.strictObject({ ...shared, kind: z.literal("ratio"), unit: z.literal("ratio", "A unidade de ratio é ratio"), numerator: amount, denominator: amount })

export const measurementSchema = z.discriminatedUnion("kind", [distributionSchema, totalSchema, ratioSchema], "Informe o tipo: distribution, total ou ratio")
export type Measurement = z.infer<typeof measurementSchema>
export type DistributionMeasurement = z.infer<typeof distributionSchema>

export const dimensionShape = { id: identifier, label, comparable: z.boolean("Informe true ou false") }
const dimensionSchema = z.strictObject(dimensionShape)
export const listOfDimensions = <Item extends z.ZodType>(item: Item) => z.array(item).max(TELEMETRY_LIMITS.dimensions, `Máximo de ${TELEMETRY_LIMITS.dimensions} dimensões`)

/** O que os contratos de teste e de produção têm em comum. */
export const batchShape = {
    batch: z.guid("Use um UUID"),
    emitter: z.guid("Use um UUID"),
    sequence: z.int("Informe um número inteiro").min(1, "Começa em 1"),
    window: z.strictObject({ from: instant, to: instant }),
    collection: z.strictObject({
        received: whole,
        discarded: z.strictObject({ invalid: whole, limit: whole, expired: whole, transport: whole }),
        sampling: z.number("Informe um número").gt(0, "Precisa ser maior que 0").max(1, "Vai até 1"),
    }),
    operations: z.array(z.strictObject({ id: operationId, feature: identifier, label, parent: operationId.nullable() })).max(TELEMETRY_LIMITS.operations, `Máximo de ${TELEMETRY_LIMITS.operations} operações`),
    measurements: z.array(measurementSchema).max(TELEMETRY_LIMITS.measurements, `Máximo de ${TELEMETRY_LIMITS.measurements} medições`),
}

export const batchSchema = z.strictObject({
    schema: z.literal(TEST_TELEMETRY_SCHEMA),
    version: z.literal(TEST_TELEMETRY_VERSION),
    ...batchShape,
    dimensions: listOfDimensions(dimensionSchema),
})
export type TelemetryBatch = z.infer<typeof batchSchema>

/** Valor que uma dimensão pode ter. Só os que são alternativas reais (`side`) formam pares. */
export interface DimensionOption {
    id: string
    label: string
    side: boolean
}

/** O que a recepção usa de um lote, em qualquer dos contratos. */
export type ReceivedBatch = Omit<TelemetryBatch, "schema" | "version" | "dimensions"> & { dimensions: (TelemetryBatch["dimensions"][number] & { values?: DimensionOption[] })[] }

/** Identidade da série: medições com a mesma chave se somam. Faixas com outros limites são outra série. */
export const seriesKey = (item: Pick<Measurement, "operation" | "metric" | "kind" | "unit" | "dimensions"> & { limits?: readonly number[] }): string =>
    JSON.stringify([item.operation, item.metric, item.kind, item.unit, Object.entries(item.dimensions).sort(([a], [b]) => (a < b ? -1 : 1)), item.limits ?? null])

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0)
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
const listOf = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.map((item) => (isRecord(item) ? item : {})) : [])
const isNumbers = (value: unknown): value is number[] => Array.isArray(value) && value.every((item) => typeof item === "number")

/** Um nome de campo também é conteúdo recebido: fora do formato de identificador, ele não volta. */
const pathOf = (path: readonly PropertyKey[]) => path.map((part) => (typeof part === "number" || /^[A-Za-z0-9_.-]{1,80}$/.test(String(part)) ? String(part) : "[campo]")).join(".")

type Report = (path: readonly PropertyKey[], message: string) => void

/** Regras entre campos. Roda mesmo com erro de formato em outro ponto, para o emissor ver todos os problemas de uma vez. */
function checkMeasurement(item: Record<string, unknown>, at: readonly PropertyKey[], report: Report): void {
    if (item.kind !== "distribution") return
    const { limits, buckets, count, outcomes, min, max } = item
    if (isNumbers(limits) && limits.some((value, index) => index > 0 && value <= limits[index - 1]!)) report([...at, "limits"], "Os limites precisam ser crescentes")
    if (isNumbers(limits) && Array.isArray(buckets) && buckets.length !== limits.length + 1) report([...at, "buckets"], "Precisa ter um item a mais que limits: falta ou sobra a faixa acima do último limite")
    if (isNumbers(buckets) && typeof count === "number" && sum(buckets) !== count) report([...at, "count"], "A soma das faixas é diferente de count")
    if (isRecord(outcomes) && isNumbers(Object.values(outcomes)) && typeof count === "number" && sum(Object.values(outcomes) as number[]) !== count) report([...at, "outcomes"], "A soma dos resultados é diferente de count")
    if (typeof min === "number" && typeof max === "number" && min > max) report([...at, "min"], "O menor valor é maior que o maior")
}

function checkRelations(raw: Record<string, unknown>, report: Report): void {
    const unique = (field: "dimensions" | "operations") => {
        const seen = new Set<unknown>()
        listOf(raw[field]).forEach(({ id }, index) => {
            if (id !== undefined && seen.has(id)) report([field, index, "id"], "Repetido no lote")
            seen.add(id)
        })
        return seen
    }
    const [dimensions, operations] = [unique("dimensions"), unique("operations")]
    listOf(raw.operations).forEach(({ id, parent }, index) => {
        if (typeof parent !== "string") return
        if (parent === id) report(["operations", index, "parent"], "A operação não pode ser a própria origem")
        else if (!operations.has(parent)) report(["operations", index, "parent"], "A operação de origem não está em operations")
    })
    const series = new Set<string>()
    listOf(raw.measurements).forEach((item, index) => {
        const at = ["measurements", index]
        if (typeof item.operation === "string" && !operations.has(item.operation)) report([...at, "operation"], "A operação não está em operations")
        const used = isRecord(item.dimensions) ? Object.keys(item.dimensions) : []
        if (used.length > TELEMETRY_LIMITS.dimensionsPerMeasurement) report([...at, "dimensions"], `Máximo de ${TELEMETRY_LIMITS.dimensionsPerMeasurement} dimensões por medição`)
        for (const id of used) if (!dimensions.has(id)) report([...at, "dimensions", id], "A dimensão não está em dimensions")
        checkMeasurement(item, at, report)
        const parsed = measurementSchema.safeParse(item)
        if (!parsed.success) return
        const key = seriesKey(parsed.data)
        if (series.has(key)) report(at, "A mesma série aparece mais de uma vez no lote")
        series.add(key)
    })
}

/** Confere versão, formato e relações do lote de um contrato. Lança `BatchRefused`. */
export function parseContract<Schema extends z.ZodType>(raw: unknown, contract: { name: string; version: number; schema: Schema }): z.infer<Schema> {
    if (isRecord(raw) && raw.schema === contract.name && raw.version !== contract.version) throw new BatchRefused("UNSUPPORTED_VERSION", [{ path: "version", message: `Envie a versão ${contract.version}` }])
    const issues = new Map<string, TelemetryIssue>()
    // Um problema por campo: a dimensão com texto livre e não declarada aparece uma vez.
    const report: Report = (path, message) => {
        const text = pathOf(path)
        if (!issues.has(text)) issues.set(text, { path: text, message })
    }
    const parsed = contract.schema.safeParse(raw)
    if (isRecord(raw)) checkRelations(raw, report)
    for (const issue of parsed.error?.issues ?? []) {
        if (issue.code === "unrecognized_keys") for (const key of issue.keys) report([...issue.path, key], "Campo desconhecido")
        else if (issue.code === "invalid_key") report(issue.path, "Use minúsculas, números, _ e -, até 40 caracteres")
        else if (issue.code === "invalid_type" && issue.input === undefined && issue.message.startsWith("Invalid")) report(issue.path, "Campo obrigatório")
        else report(issue.path, issue.message.startsWith("Invalid") ? "Valor não aceito" : issue.message)
    }
    if (issues.size) throw new BatchRefused("INVALID_BATCH", [...issues.values()].slice(0, TELEMETRY_LIMITS.details))
    if (!parsed.success) throw new BatchRefused("INVALID_BATCH")
    return parsed.data
}

export const parseBatch = (raw: unknown): TelemetryBatch => parseContract(raw, { name: TEST_TELEMETRY_SCHEMA, version: TEST_TELEMETRY_VERSION, schema: batchSchema })

export const hourOf = (at: Date | number): Date => new Date(Math.floor(Number(at) / 3_600_000) * 3_600_000)

/** Confere a janela contra o relógio e o início da publicação. Devolve a hora em que o lote é somado. */
export function checkWindow({ window }: Pick<TelemetryBatch, "window">, startedAt: Date, now: Date): { from: Date; to: Date; hour: Date } {
    const [from, to] = [new Date(window.from), new Date(window.to)]
    const refuse = (field: "from" | "to", message: string): never => {
        throw new BatchRefused("WINDOW_INVALID", [{ path: `window.${field}`, message }])
    }
    if (to <= from) refuse("to", "O fim precisa ser depois do início")
    if (Number(to) - Number(from) > TELEMETRY_LIMITS.windowMs) refuse("to", "A janela vai até 5 minutos")
    const hour = hourOf(from)
    if (Number(to) > Number(hour) + 3_600_000) refuse("to", "A janela não pode atravessar a hora cheia em UTC")
    if (from < startedAt) refuse("from", "A janela começa antes da publicação")
    if (Number(now) - Number(from) > TELEMETRY_LIMITS.windowAgeMs) refuse("from", "A janela tem mais de 24 horas")
    if (Number(to) - Number(now) > TELEMETRY_LIMITS.windowAheadMs) refuse("to", "A janela está no futuro: confira o relógio do servidor")
    return { from, to, hour }
}
