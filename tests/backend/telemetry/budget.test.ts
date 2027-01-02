import { beforeAll, expect, it, vi } from "vitest"
import {
    CAMPAIGN_AI_AREAS,
    CAMPAIGN_AI_ORIGINS,
    CAMPAIGN_BROWSER_OPERATIONS,
    CAMPAIGN_ENCOUNTER_DIRECTIONS,
    CAMPAIGN_FORMAT_CHANGES,
    CAMPAIGN_LEFT_CHARACTERS,
    CAMPAIGN_READINESS_ENDS,
    CAMPAIGN_PACE_DIRECTIONS,
    CAMPAIGN_PACE_RECOVERIES,
    CAMPAIGN_RECOVERIES,
    CAMPAIGN_RESULTS,
    CAMPAIGN_ROOM_CLOSES,
    CAMPAIGN_SERVER_OPERATIONS,
    CAMPAIGN_STAGES,
    CAMPAIGN_ADAPT_DECISIONS,
    CAMPAIGN_TIME_PROPOSALS,
    CAMPAIGN_TRANSPORTS,
    syncHeaders,
    type CampaignOperation,
} from "@/features/campaigns/telemetry-catalog"
import { STORY_CHOICES } from "@/features/campaigns/conclusion/constants"
import { CAMPAIGN_FORMATS } from "@/features/campaigns/format/constants"
import { countAdaptation, countAiUsage, countBytes, countCampaign, countCommand, countEncounterEnd, countFormat, countLeftBeforeReady, countLost, countPaceEnd, countPaceRecovery, countReadinessEnded, countRecovery, countRoomClosed, countRoomOpened, countStoryChoice, countTimeProposal, observeFirstReady, observeStage, observeStoryReview, recoveryProof, seedCampaignSeries } from "@/features/campaigns/server/telemetry"
import { CAMPAIGN_SERIES_QUOTA, PREPARATION_SERIES_QUOTA, TELEMETRY_SCRAPE_SAMPLES_BUDGET, TELEMETRY_SCRAPE_SAMPLES_LIMIT, TELEMETRY_SERIES_LIMIT } from "@/features/telemetry/budget"
import { TELEMETRY_CATALOG } from "@/features/telemetry/catalog"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { publishPreparation } from "./preparation-sample"
import { AI_CONSUMPTION_ORIGIN_LABELS } from "@/features/ai/origins"
import { HttpMetrics } from "@/lib/observability/metrics"
import { measurePlan, PLAN_SIGNALS } from "@/features/maddox/server/plan/telemetry"

const operations = Object.keys(CAMPAIGN_SERVER_OPERATIONS) as CampaignOperation[]
const samples = (text: string) => text.split("\n").filter((line) => line && !line.startsWith("#"))

vi.mock("@/features/perfix/server/auth", () => ({ auth: async () => ({ userId: "p" }) }))

const isPreparation = (line: string) => line.startsWith("dndicas_preparation_") || line.includes('operation="preparation.')
/** Séries, e não amostras: uma de duração tem várias linhas. */
const seriesOf = (lines: string[]) => new Set(lines.map((line) => line.slice(0, line.lastIndexOf(" ")).replace(/_(bucket|sum|count)(?=[{ ]|$)/, "").replace(/,?le="[^"]*"/, "").replace("{}", ""))).size

/** Tudo o que Campanhas e a Preparação conseguem publicar, de uma vez. */
beforeAll(async () => {
    telemetry.configure({ enabled: true, sampleRate: 1 })
    seedCampaignSeries()
    for (const operation of operations) for (const result of CAMPAIGN_RESULTS) countCampaign(operation, result, 0.2)
    for (const transport of CAMPAIGN_TRANSPORTS) for (const repeated of [true, false]) countCommand(transport, repeated)
    for (const format of CAMPAIGN_FORMATS) for (const change of CAMPAIGN_FORMAT_CHANGES) countFormat(format, change)
    for (const reason of CAMPAIGN_READINESS_ENDS) countReadinessEnded(reason)
    for (const character of CAMPAIGN_LEFT_CHARACTERS) countLeftBeforeReady(character)
    observeFirstReady(new Date())
    for (const choice of STORY_CHOICES) countStoryChoice(choice)
    observeStoryReview(1_000, 61_000)
    for (const direction of ["in", "out"] as const) countBytes(direction, 10)
    vi.stubEnv("AUTH_SECRET", "segredo-de-teste")
    const headers = new Headers(syncHeaders("fallback", recoveryProof("c", "p")))
    for (const outcome of CAMPAIGN_RECOVERIES) await countRecovery({ headers, campaignId: "c", operation: outcome }, outcome)
    countLost("p", 1)
    countRoomOpened()
    for (const reason of CAMPAIGN_ROOM_CLOSES) countRoomClosed(reason)
    for (const stage of CAMPAIGN_STAGES) for (const phase of ["wait", "work"] as const) observeStage(stage, phase, 1_000, 61_000)
    for (const origin of Object.keys(CAMPAIGN_AI_ORIGINS)) {
        countAiUsage(origin, { charged: 0.1, estimated: 0.2, input: 10, output: 5 })
        countAiUsage(origin, {})
    }
    for (const left of [60_000, -60_000, null]) countPaceEnd(left)
    for (const outcome of CAMPAIGN_PACE_RECOVERIES) countPaceRecovery(outcome)
    for (const difference of [10, -10]) countEncounterEnd(difference)
    for (const outcome of CAMPAIGN_TIME_PROPOSALS) countTimeProposal(outcome)
    for (const decision of ["applied", "ignored", "undone"] as const) countAdaptation(decision, CAMPAIGN_ADAPT_DECISIONS[decision])
    publishPreparation()
    for (const signal of PLAN_SIGNALS) measurePlan(signal)
})

it("Campanhas e Preparação cabem cada uma na própria cota, sem descartar nenhuma série", () => {
    const lines = samples(telemetry.render())
    expect(seriesOf(lines.filter((line) => !isPreparation(line)))).toBeLessThanOrEqual(CAMPAIGN_SERIES_QUOTA)
    expect(seriesOf(lines.filter(isPreparation))).toBeLessThanOrEqual(PREPARATION_SERIES_QUOTA)
    expect(telemetry.status().series).toBeLessThanOrEqual(TELEMETRY_SERIES_LIMIT)
    expect(telemetry.render()).toContain("\ntelemetry_series_limited_total 0\n")
})

it("tudo cabe numa coleta do Prometheus, com folga para as métricas HTTP crescerem", () => {
    expect(samples(new HttpMetrics().render() + telemetry.render()).length).toBeLessThan(TELEMETRY_SCRAPE_SAMPLES_BUDGET)
    expect(TELEMETRY_SCRAPE_SAMPLES_BUDGET).toBeLessThan(TELEMETRY_SCRAPE_SAMPLES_LIMIT)
})

it("cada operação publica só os resultados declarados, e o não previsto vira recusa", () => {
    const text = telemetry.render()
    for (const operation of operations) {
        const results = [...text.matchAll(new RegExp(`dndicas_campaign_operations_total\\{operation="${operation.replace(".", "\\.")}",result="(\\w+)"\\}`, "g"))].map(([, result]) => result)
        expect(results.sort(), operation).toEqual([...CAMPAIGN_SERVER_OPERATIONS[operation]].sort())
    }
})

it("os nomes são estáveis e estão no formato que o Prognóstico lê", () => {
    // Renomear quebra o histórico do Opex: mude aqui só junto com o cadastro dele e com `aicontext/modules/telemetry.md`.
    expect(TELEMETRY_CATALOG.names.filter((name) => name.startsWith("campaigns."))).toEqual([
        "campaigns.table.open",
        "campaigns.table.scene",
        "campaigns.table.reconnect",
        "campaigns.table.command",
        "campaigns.table.render",
        "campaigns.call.join",
        "campaigns.call.reconnect",
        "campaigns.pregen.claim",
        "campaigns.lobby.update",
        "campaigns.sheet.fit",
        "campaigns.sheet.zoom",
        "campaigns.encounter.consult",
    ])
    expect(operations).toEqual([
        "format.save", "invite.accept", "lobby.ready", "member.leave", "member.remove", "sheet.link", "npc.save", "pregen.release", "table.join", "table.move", "table.draw", "table.edit",
        "table.history", "table.explore", "scene.activate", "scene.expose", "dice.roll", "dice.check", "combat.command", "call.admit", "recording.command",
        "recording.finish", "transcript.queue", "transcript.start", "transcript.retry", "transcript.finish", "analysis.queue", "analysis.start",
        "analysis.retry", "analysis.reprocess", "analysis.finish", "analysis.review", "analysis.publish", "journal.save", "journal.publish", "journal.consult",
        "story.close", "story.publish",
        "pacing.use", "pacing.improvise", "pacing.adapt", "encounter.alternative",
    ])
    const text = telemetry.render()
    expect(text).toMatch(/^app_operation_duration_seconds_count\{feature="campaigns",operation="campaigns\.table\.open",side="browser",outcome="ok",error_type="none"\} 0$/m)
    expect(text).toMatch(/^app_operation_release_total\{operation="campaigns\.table\.open",outcome="ok",release_age="0"\} 0$/m)
    expect(text).toMatch(/^dndicas_campaign_operation_duration_seconds_bucket\{operation="dice\.roll",le="\+Inf"\} \d+$/m)
    expect(CAMPAIGN_BROWSER_OPERATIONS.every(({ side }) => side === "browser")).toBe(true)
})

it("só valores do catálogo viram rótulo", () => {
    countCampaign("dice.roll", "507f1f77bcf86cd799439011" as never)
    countAiUsage("campanha-secreta", { charged: 9, estimated: 9, input: 9 })
    const allowed = new Set<string>([
        ...operations, ...CAMPAIGN_RESULTS, ...TELEMETRY_CATALOG.names, ...CAMPAIGN_ROOM_CLOSES, ...CAMPAIGN_STAGES, ...CAMPAIGN_AI_AREAS,
        ...CAMPAIGN_TRANSPORTS, ...CAMPAIGN_RECOVERIES, "input", "output", "new", "repeated", "in", "out", "wait", "work", "charged", "estimated",
        ...CAMPAIGN_FORMATS, ...CAMPAIGN_FORMAT_CHANGES, ...CAMPAIGN_PACE_DIRECTIONS, ...CAMPAIGN_ENCOUNTER_DIRECTIONS, ...CAMPAIGN_PACE_RECOVERIES, ...CAMPAIGN_TIME_PROPOSALS, ...Object.keys(CAMPAIGN_ADAPT_DECISIONS), ...CAMPAIGN_ADAPT_DECISIONS.applied, ...STORY_CHOICES, ...CAMPAIGN_READINESS_ENDS, ...CAMPAIGN_LEFT_CHARACTERS, "campaigns", "browser", "none", "validation", "unauthorized", "not_found", "conflict", "rate_limited", "timeout", "network", "server", "unknown",
        "0", "1", "2", "3", "4", "5", "other",
    ])
    const values = samples(telemetry.render()).filter((line) => !isPreparation(line)).flatMap((line) => [...line.matchAll(/(\w+)="([^"]*)"/g)].filter(([, name]) => name !== "le").map(([, , value]) => value))
    expect(values.length).toBeGreaterThan(1000)
    expect(values.filter((value) => !allowed.has(value!))).toEqual([])
})

it("toda origem de custo publicada existe no painel de consumo", () => {
    for (const origin of Object.keys(CAMPAIGN_AI_ORIGINS)) expect(Object.keys(AI_CONSUMPTION_ORIGIN_LABELS)).toContain(origin)
})

// Por último: o lote altera os contadores que os casos acima leem.
it("com o transporte do navegador em uso, o limite do processo fica cheio: medir outra coisa exige abrir espaço antes", async () => {
    // Um lote com perdas cria as séries do próprio SDK. Foi por isso que o `engine.grid` (DND-190) ficou só no aparelho.
    const loss = { dropped: 1, failed: 1, refused: 1, sends: 1, sendMs: 5 },
        signals = [{ operation: "campaigns.table.open", outcome: "ok", durationMs: 1, sampleRate: 1 }]
    const body = JSON.stringify({ v: 1, id: crypto.randomUUID(), release: { version: "1", buildId: null }, loss, signals })
    const headers = { "Content-Type": "application/json", Origin: "http://localhost", Host: "localhost" }
    expect((await telemetry.ingest(new Request("http://localhost/api/telemetry", { method: "POST", headers, body }), { session: "p" })).status).toBe(200)
    expect(telemetry.status().series).toBe(TELEMETRY_SERIES_LIMIT)
    expect(samples(telemetry.render()).filter(line => line.startsWith("dndicas_preparation_maddox_plan_total"))).toHaveLength(8)
    expect(samples(new HttpMetrics().render() + telemetry.render()).length).toBeLessThan(TELEMETRY_SCRAPE_SAMPLES_BUDGET)
    expect(TELEMETRY_CATALOG.names.filter((name) => name.includes("engine"))).toEqual([])
})
