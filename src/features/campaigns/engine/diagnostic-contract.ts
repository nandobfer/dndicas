import { z } from "zod"
import { dimensions, limits, operations, type Dimension } from "./diagnostic-catalog"

/** Entre a página da mesa e o servidor do Dndicas. O contrato com o Opex é outro (`telemetry/server/production-diagnostics-contract.ts`). */
export const LOT_BYTES = 16 * 1024
/** Maior intervalo observado em um lote. */
export const SPAN_MS = 5 * 60_000
/** Observação mais antiga que isto não é mais somada. O servidor reconhece reenvios pelo mesmo tempo. */
export const AGE_MS = 10 * 60_000
export const hourOf = (at: number) => Math.floor(at / 3_600_000)
/** Bem acima do que um minuto de uso produz. */
const MOST = { count: 100_000, ms: 10 * 60_000 * 1000, bytes: Number.MAX_SAFE_INTEGER, ratio: Number.MAX_SAFE_INTEGER }

const amount = z.number().min(0).max(Number.MAX_SAFE_INTEGER),
    whole = z.int().min(0).max(MOST.count),
    named = {
        operation: z.string().max(80),
        metric: z.string().max(40),
        dimensions: z.strictObject({
            engine: z.enum(dimensions.engine.values).optional(),
            gesture: z.enum(dimensions.gesture.values).optional(),
            complexity: z.enum(dimensions.complexity.values).optional(),
            quality: z.enum(dimensions.quality.values).optional(),
            platform: z.enum(dimensions.platform.values).optional(),
        } satisfies Record<Dimension, z.ZodType>),
    }
const series = z
    .discriminatedUnion("kind", [
        z.strictObject({ ...named, kind: z.literal("distribution"), count: whole.min(1), sum: amount, min: amount, max: amount, buckets: z.array(whole).max(25) }),
        z.strictObject({ ...named, kind: z.literal("total"), total: amount }),
        z.strictObject({ ...named, kind: z.literal("ratio"), numerator: amount, denominator: amount }),
    ])
    .refine((item) => {
        const metrics = operations.get(item.operation)?.metrics,
            metric = metrics && Object.hasOwn(metrics, item.metric) ? metrics[item.metric] : undefined
        if (metric?.kind !== item.kind || Object.keys(item.dimensions).sort().join() !== [...metric.by].sort().join()) return false
        if (item.kind === "total") return item.total <= MOST[metric.unit]
        if (item.kind === "ratio") return item.numerator <= item.denominator
        // A soma vem de números quebrados: a folga é só a do arredondamento.
        const slack = 1e-6 * (1 + item.sum),
            edges: readonly number[] = limits[metric.unit as keyof typeof limits],
            bandOf = (value: number) => {
                const at = edges.findIndex((limit) => value <= limit)
                return at < 0 ? edges.length : at
            }
        return (
            item.min <= item.max &&
            item.sum >= item.min * item.count - slack &&
            item.sum <= item.max * item.count + slack &&
            item.buckets.length === edges.length + 1 &&
            item.buckets.findIndex(Boolean) === bandOf(item.min) &&
            item.buckets.findLastIndex(Boolean) === bandOf(item.max) &&
            item.buckets.reduce((sum, count) => sum + count, 0) === item.count
        )
    })

export const lotSchema = z.strictObject({
    version: z.literal(1),
    /** Aleatório, só deste lote: o reenvio não soma de novo. */
    id: z.uuid(),
    publication: z.string().min(1).max(40),
    release: z.string().max(40),
    /** Taxa com que esta abertura da mesa foi sorteada. */
    sampling: z.number().gt(0).max(1),
    /** Da primeira à última observação, no relógio do servidor. Não atravessa a hora cheia, e o reenvio mantém o mesmo. */
    window: z.strictObject({ from: z.int().min(0), to: z.int().min(0) }).refine(({ from, to }) => from <= to && to - from <= SPAN_MS && hourOf(from) === hourOf(to)),
    series: z.array(series).min(1).max(200),
})
export type Lot = z.infer<typeof lotSchema>
export type Interval = Lot["window"]

/** O que houve com as medições de um lote. */
export type Receipt = {
    /** Envio ao Opex que leva as aceitas. `null` quando nenhuma entrou. */
    batch: string | null
    accepted: number
    discarded: number
}

/** Situação da coleta neste servidor. Só com `enabled` a página envia. */
export type CollectionReply = Receipt & {
    enabled: boolean
    /** Relógio do servidor. A página data as observações por ele. */
    now: number
    /** Implantação no ar. Muda a cada publicação, e uma página aberta antes não soma na seguinte. */
    publication: string | null
    /** O Opex está respondendo. */
    available: boolean
    /** Dos envios que levam medições desta pessoa, os que o Opex confirmou ter gravado e os que se perderam. */
    confirmed: string[]
    lost: string[]
}
