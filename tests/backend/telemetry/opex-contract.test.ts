import { beforeAll, expect, it } from "vitest"
import { z } from "zod"
import { CAMPAIGN_BROWSER_OPERATIONS, CAMPAIGN_RESULTS, CAMPAIGN_SERVER_OPERATIONS, CAMPAIGN_UNTIMED, type CampaignOperation } from "@/features/campaigns/telemetry-catalog"
import { countCampaign, seedCampaignSeries } from "@/features/campaigns/server/telemetry"
import { telemetry } from "@/features/telemetry/server/telemetry"
import record from "../../../docs/campaigns/dnd-108/opex.json"
import { collect } from "./signals"

/**
 * O cadastro que o dono faz no Opex (`docs/campaigns/dnd-108/opex.json`) contra a amostra que o dndicas publica. O contrato e a leitura
 * são transcritos do repositório `opex`, em `src/features/observability`: `project-schemas.ts` e `metric-types.ts` (cadastro),
 * `prometheus-source.ts` (`outcomeOf`, `rowsOf`) e `logic/percentiles.ts` (faixas). Se mudarem lá, mude aqui.
 */
const metricName = z.string().regex(/^[a-zA-Z_:][a-zA-Z0-9_:]{0,120}$/).refine((name) => !/^(?:app_operation_|telemetry_)/.test(name))
const labelName = z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,60}$/)
const names = z.array(z.strictObject({ value: z.string().min(1).max(120), label: z.string().min(1).max(60), feature: z.string().min(1).max(60) })).max(100)
const group = z.strictObject({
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
const OPERATION_VALUE = /^[\w.:<>{}/-]{1,80}$/

const operations = Object.keys(CAMPAIGN_SERVER_OPERATIONS) as CampaignOperation[]
const mapping = group.parse(record.group)

type Sample = { labels: Record<string, string>; value: number }
const samplesOf = (metric: string): Sample[] =>
    telemetry
        .render()
        .split("\n")
        .filter((row) => row.startsWith(`${metric}{`))
        .map((row) => ({ labels: Object.fromEntries([...row.matchAll(/(\w+)="([^"]*)"/g)].map(([, name, value]) => [name!, value!])), value: Number(row.slice(row.lastIndexOf(" ") + 1)) }))

/** O que o Opex conclui da amostra: um valor sem classificação vira `unknown`. */
function read(operation: string) {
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

beforeAll(() => {
    collect()
    seedCampaignSeries()
    for (const operation of operations) for (const result of CAMPAIGN_SERVER_OPERATIONS[operation]) countCampaign(operation, result, 0.2)
})

it("o cadastro é aceito pelo contrato do Opex e nomeia tudo o que o dndicas publica", () => {
    expect(names.safeParse(record.sdkNames).error).toBeUndefined()
    expect(mapping.names.map(({ value }) => value)).toEqual(operations)
    expect(record.sdkNames.map(({ value, label }) => [value, label])).toEqual(CAMPAIGN_BROWSER_OPERATIONS.map(({ name, label }) => [name, label]))
    expect(mapping.total.outcomes.map(({ value }) => value)).toEqual([...CAMPAIGN_RESULTS])
    expect([...operations, ...record.sdkNames.map(({ value }) => value)].filter((value) => !OPERATION_VALUE.test(value))).toEqual([])
})

it("a amostra lida com o cadastro separa concluído, recusa, falha e desistência, sem nada por identificar", () => {
    expect(read("scene.activate").outcomes).toEqual({ ok: 1, client: 3, server: 1, cancelled: 1 })
    expect(read("transcript.finish").outcomes).toEqual({ ok: 1, client: 1, failure: 1, server: 1 })
    expect(read("journal.consult").outcomes).toEqual({ ok: 1, client: 2, server: 1 })
    for (const operation of operations) {
        const { outcomes } = read(operation)
        expect(Object.keys(outcomes), operation).not.toContain("unknown")
        expect(Object.values(outcomes).reduce((sum, value) => sum + value, 0), operation).toBe(CAMPAIGN_SERVER_OPERATIONS[operation].length)
    }
})

it("as faixas de tempo chegam completas e acumuladas, e as etapas longas não publicam tempo aqui", () => {
    const limits = ["0.05", "0.1", "0.25", "0.5", "1", "2.5", "5", "10", "30", "+Inf"]
    for (const operation of operations) {
        const { buckets, seconds } = read(operation)
        if (CAMPAIGN_UNTIMED.has(operation)) {
            expect([buckets, seconds], operation).toEqual([[], undefined])
            continue
        }
        const total = CAMPAIGN_SERVER_OPERATIONS[operation].length
        expect(buckets.map(({ labels, value }) => [labels.le, value]), operation).toEqual(limits.map((le) => [le, Number(le) < 0.2 ? 0 : total]))
        expect(seconds, operation).toBeCloseTo(total * 0.2)
    }
})

it("toda operação leva a uma entrega, e toda entrega, ao épico e à issue", () => {
    const deliveries: Record<string, string[]> = record.deliveries
    const tasks: Record<string, { issue: number; epic: string }> = record.tasks
    expect(Object.keys(deliveries)).toEqual([...operations, ...CAMPAIGN_BROWSER_OPERATIONS.map(({ name }) => name)])
    expect(Object.entries(deliveries).filter(([, codes]) => !codes.length || codes.some((code) => !tasks[code]))).toEqual([])
    expect([...new Set(Object.values(deliveries).flat())].sort()).toEqual(Object.keys(tasks).sort())
    expect(new Set(Object.values(tasks).map(({ issue }) => issue)).size).toBe(Object.keys(tasks).length)
    expect([...new Set(Object.values(tasks).map(({ epic }) => epic))].sort()).toEqual(["DND-123", "DND-83"])
    // O Opex chega ao deploy por aqui: ambiente que publica o app e repositório dos commits.
    expect([record.project, record.environment, record.repository]).toEqual(["dndicas", "dndicas-prod", "nandobfer/dndicas"])
})
