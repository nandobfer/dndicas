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
/**
 * Se existem observações com este mínimo, máximo, soma e contagem por faixa. Cada extremo ocorreu ao menos uma vez; as outras observações ficam
 * entre os limites da faixa delas, sem passar dos extremos.
 */
function possible({ count, sum, min, max, buckets }: { count: number; sum: number; min: number; max: number; buckets: readonly number[] }, edges: readonly number[]) {
    const bandOf = (value: number) => {
        const at = edges.findIndex((limit) => value <= limit)
        return at < 0 ? edges.length : at
    }
    const first = bandOf(min),
        last = bandOf(max)
    if (min > max || buckets.length !== edges.length + 1 || buckets.findIndex(Boolean) !== first || buckets.findLastIndex(Boolean) !== last || buckets.reduce((all, own) => all + own, 0) !== count) return false
    // A soma vem de números quebrados: a folga é só a do arredondamento.
    const slack = 1e-6 * (1 + sum)
    if (min === max) return Math.abs(sum - min * count) <= slack
    const others = [...buckets]
    others[first]--
    others[last]--
    if (others[first] < 0 || others[last] < 0) return false
    let least = min + max,
        most = min + max
    others.forEach((own, i) => {
        if (!own) return
        least += own * Math.max(min, edges[i - 1] ?? 0)
        most += own * Math.min(max, edges[i] ?? max)
    })
    return sum >= least - slack && sum <= most + slack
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
        return possible(item, limits[metric.unit as keyof typeof limits])
    })

export const lotSchema = z.strictObject({
    version: z.literal(1),
    /** Aleatório, só deste lote: o reenvio não soma de novo. */
    id: z.uuid(),
    publication: z.string().min(1).max(40),
    /** A do servidor quando o lote foi montado. O reenvio mantém a mesma. */
    generation: z.uuid(),
    /** O período de coleta que a página conhecia ao medir. */
    period: z.int().min(0),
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

/**
 * O que houve com o lote deste pedido. `received`: somado agora ou antes, e vale o recibo. `refused`: a coleta está desligada, ou esteve em
 * parte do que ele mediu, e nada dele entrou.
 * `unknown`: foi montado antes de o servidor reiniciar, e não dá para saber se já tinha entrado. `null`: o pedido só perguntou a situação.
 */
export type LotResult = "received" | "refused" | "unknown" | null

/** Situação da coleta neste servidor. Só com `enabled` a página envia. */
export type CollectionReply = Receipt & {
    result: LotResult
    enabled: boolean
    /** Relógio do servidor. A página data as observações por ele. */
    now: number
    /** Implantação no ar. Muda a cada publicação, e uma página aberta antes não soma na seguinte. */
    publication: string | null
    /** Muda quando o servidor reinicia e esquece os lotes que já somou, mesmo sem publicação nova. Não segue para o Opex. */
    generation: string | null
    /** Desde quando a coleta está ligada sem interrupção, no relógio do servidor. Religar abre outro período. `null`: desligada. */
    period: number | null
    /** Taxas de amostragem aceitas. Fora delas, a página precisa recarregar para sortear de novo. */
    rates: number[]
    /** O Opex está respondendo. */
    available: boolean
    /** Dos envios que levam medições desta pessoa, os que o Opex confirmou ter gravado e os que se perderam. */
    confirmed: string[]
    lost: string[]
}
