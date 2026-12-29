import { z } from "zod"
import { dimensions, limits, operations, type Dimension } from "./diagnostic-catalog"

/** Entre a página da mesa e o servidor do Dndicas. O contrato com o Opex é outro (`telemetry/server/epic-diagnostics.ts`). */
export const LOT_BYTES = 16 * 1024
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
        const slack = 1e-6 * (1 + item.sum)
        return (
            item.min <= item.max &&
            item.sum >= item.min * item.count - slack &&
            item.sum <= item.max * item.count + slack &&
            item.buckets.length === limits[metric.unit as keyof typeof limits].length + 1 &&
            item.buckets.reduce((sum, count) => sum + count, 0) === item.count
        )
    })

export const lotSchema = z.strictObject({
    version: z.literal(1),
    /** Aleatório, só deste lote: o reenvio não soma de novo. */
    id: z.uuid(),
    publication: z.string().min(1).max(40),
    release: z.string().max(40),
    series: z.array(series).min(1).max(200),
})
export type Lot = z.infer<typeof lotSchema>

/** Situação da coleta neste servidor. Só com `enabled` a página envia. */
export type CollectionReply = {
    enabled: boolean
    /** Versão de teste no ar. Muda a cada publicação, e uma página aberta antes não soma na seguinte. */
    publication: string | null
    /** O Opex está respondendo. */
    available: boolean
    /** Para onde foi o lote deste pedido. */
    batch: string | null
    /** Últimos envios que o Opex confirmou ter gravado, e os que se perderam. */
    confirmed: string[]
    lost: string[]
}
