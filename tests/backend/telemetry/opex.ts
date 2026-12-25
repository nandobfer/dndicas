import { z } from "zod"
import { telemetry } from "@/features/telemetry/server/telemetry"

/**
 * O contrato do cadastro no Opex e a leitura que ele faz da amostra do dndicas, transcritos do repositório `opex`, em `src/features/observability`: `project-schemas.ts` e `metric-types.ts` (cadastro),
 * `prometheus-source.ts` (`outcomeOf`, `rowsOf`) e `logic/percentiles.ts` (faixas). Se mudarem lá, mude aqui.
 */
const metricName = z.string().regex(/^[a-zA-Z_:][a-zA-Z0-9_:]{0,120}$/).refine((name) => !/^(?:app_operation_|telemetry_)/.test(name))
const labelName = z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,60}$/)
export const names = z.array(z.strictObject({ value: z.string().min(1).max(120), label: z.string().min(1).max(60), feature: z.string().min(1).max(60) })).max(100)
export const group = z.strictObject({
    layer: z.enum(["operation", "request"]),
    operationLabel: labelName,
    total: z.strictObject({
        metric: metricName,
        outcomeLabel: labelName,
        outcomes: z.array(z.strictObject({ value: z.string().min(1).max(120), outcome: z.enum(["ok", "client", "server", "failure", "cancelled"]) })).max(100),
    }),
    histogram: metricName,
    names,
})
/** Os grupos complementares: um contador sem tempo, ou uma operação só (`single`), sem rótulo que a separe. */
export const complementaryGroup = z.strictObject({
    layer: z.enum(["operation", "request"]),
    operationLabel: labelName.optional(),
    single: z.string().regex(/^[\w-]{1,40}$/).optional(),
    total: group.shape.total.partial({ outcomeLabel: true, outcomes: true }).extend({ outcome: z.enum(["ok", "client", "server", "failure", "cancelled"]).optional() }),
    histogram: metricName.optional(),
    names,
})
export const OPERATION_VALUE = /^[\w.:<>{}/-]{1,80}$/

type Sample = { labels: Record<string, string>; value: number }
export const samplesOf = (metric: string): Sample[] =>
    telemetry
        .render()
        .split("\n")
        .filter((row) => row.startsWith(`${metric}{`))
        .map((row) => ({ labels: Object.fromEntries([...row.matchAll(/(\w+)="([^"]*)"/g)].map(([, name, value]) => [name!, value!])), value: Number(row.slice(row.lastIndexOf(" ") + 1)) }))

/** O que o Opex conclui da amostra: um valor sem classificação vira `unknown`. */
export function read(mapping: z.infer<typeof group>, operation: string) {
    const outcomes: Record<string, number> = {}
    for (const { labels, value } of samplesOf(mapping.total.metric)) {
        if (labels[mapping.operationLabel] !== operation || !value) continue
        const outcome = mapping.total.outcomes.find((item) => item.value === labels[mapping.total.outcomeLabel])?.outcome ?? "unknown"
        outcomes[outcome] = (outcomes[outcome] ?? 0) + value
    }
    const buckets = samplesOf(`${mapping.histogram}_bucket`).filter(({ labels }) => labels[mapping.operationLabel] === operation)
    const seconds = samplesOf(`${mapping.histogram}_sum`).find(({ labels }) => labels[mapping.operationLabel] === operation)?.value
    return { outcomes, buckets, seconds }
}
