import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { IncomingMessage, ServerResponse } from "node:http"
import { detailEnabled } from "@/features/telemetry/server/detail"
import { EpicDiagnostics } from "@/features/telemetry/server/epic-diagnostics"
import { startTelemetry, syncTelemetry, telemetryEnvironment } from "@/features/telemetry/server/settings"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { getIntegrationDef } from "@/lib/integrations/catalog"
import { HttpMetrics } from "@/lib/observability/metrics"
import { metricsHandler } from "@/lib/observability/prometheus"
import { outcomes } from "./signals"

const m = vi.hoisted(() => ({ config: vi.fn(), production: false }))
vi.mock("@/lib/integrations/config", () => ({ getIntegrationConfig: m.config }))
vi.mock("@/lib/integrations/deployment", async (original) => ({ ...(await original<object>()), isProductionDeployment: () => m.production }))

const saved = { productionEnabled: true, previewEnabled: false, developmentEnabled: false, samplePercent: 50 }
beforeEach(() => {
    m.config.mockResolvedValue(saved)
    m.production = false
    telemetry.configure({ enabled: false, sampleRate: 1 })
})
afterEach(() => {
    vi.unstubAllEnvs()
    vi.useRealTimers()
})

it("cada ambiente segue a própria opção", async () => {
    expect(telemetryEnvironment()).toBe("development")
    expect(await syncTelemetry()).toMatchObject({ enabled: false })
    vi.stubEnv("OPEX_PREVIEW", "1")
    expect(telemetryEnvironment()).toBe("preview")
    expect(await syncTelemetry()).toMatchObject({ enabled: false })
    m.production = true
    expect(telemetryEnvironment()).toBe("production")
    expect(await syncTelemetry()).toEqual({ enabled: true, sampleRate: 0.5 })
})

it("nasce ligada só em produção e não guarda credencial", () => {
    const { publicFields, secretFields } = getIntegrationDef("telemetria")
    expect(secretFields).toEqual([])
    const defaults = Object.fromEntries(publicFields.map((field) => [field.key, field.defaultValue]))
    expect(Object.keys(defaults).sort()).toEqual(["developmentEnabled", "previewEnabled", "productionDetailEnabled", "productionEnabled", "samplePercent"])
    expect([defaults.productionEnabled, defaults.previewEnabled, defaults.developmentEnabled, defaults.productionDetailEnabled].map(String)).toEqual(["true", "false", "false", "false"])
})

it("sem conseguir ler a configuração, mantém a última conhecida", async () => {
    m.production = true
    await syncTelemetry()
    m.config.mockRejectedValue(new Error("banco fora"))
    expect(await syncTelemetry()).toEqual({ enabled: true, sampleRate: 0.5 })
})

it("acompanha a mudança do cartão sem reiniciar", async () => {
    vi.useFakeTimers({ toFake: ["setInterval"] })
    m.production = true
    startTelemetry()
    await vi.waitFor(() => expect(telemetry.settings().enabled).toBe(true))
    m.config.mockResolvedValue({ ...saved, productionEnabled: false })
    vi.advanceTimersByTime(30_000)
    await vi.waitFor(() => expect(telemetry.settings().enabled).toBe(false))
})

it("sai no endpoint que já existe, junto das métricas HTTP, com o que é contado em zero", async () => {
    m.production = true
    await syncTelemetry()
    const res = { writeHead: vi.fn().mockReturnThis(), end: vi.fn() }
    metricsHandler(new HttpMetrics())({ method: "GET", url: "/metrics", socket: { remoteAddress: "192.168.176.10" }, headers: {} } as unknown as IncomingMessage, res as unknown as ServerResponse)
    const body = res.end.mock.calls[0]![0] as string
    expect(body).toMatch(/^dndicas_process_cpu_seconds_total /m)
    expect(body).toMatch(/^telemetry_collection_enabled 1$/m)
    expect(body).toMatch(/^dndicas_campaign_operations_total\{operation="table\.join",result="ok"\} 0$/m)
    expect(outcomes("table.join")).toEqual({})
    // Formato do Prometheus: cada família aparece uma vez só, e nenhuma linha fica colada na seguinte.
    const families = [...body.matchAll(/^# TYPE (\S+)/gm)].map(([, name]) => name)
    expect(new Set(families).size).toBe(families.length)
    for (const line of body.split("\n")) expect(line).toMatch(/^$|^# (HELP|TYPE) \S+ .+$|^[a-z_]+(\{[^{}]*\})? -?[\d.e+-]+$/)
})

it("o diagnóstico detalhado tem opção própria, desligada para quem já tinha a integração salva", async () => {
    m.production = true
    await syncTelemetry()
    expect(detailEnabled()).toBe(false)
    m.config.mockResolvedValue({ ...saved, productionDetailEnabled: true })
    expect(await syncTelemetry()).toEqual({ enabled: true, sampleRate: 0.5 })
    expect(detailEnabled()).toBe(true)
    m.config.mockRejectedValue(new Error("banco fora"))
    await syncTelemetry()
    expect(detailEnabled()).toBe(true)
    m.config.mockResolvedValue(saved)
    await syncTelemetry()
    expect(detailEnabled()).toBe(false)
})

it("desligar e religar entre duas verificações do emissor ainda abre outro período de coleta", async () => {
    m.production = true
    const emitter = new EpicDiagnostics({ kind: "production", url: "https://opex.example", token: "t", publication: "p", commit: "c".repeat(40) }),
        runtime = globalThis as { __dndicasEpicDiagnostics?: unknown },
        before = runtime.__dndicasEpicDiagnostics
    runtime.__dndicasEpicDiagnostics = emitter
    try {
        const apply = async (productionDetailEnabled: boolean) => {
            m.config.mockResolvedValue({ ...saved, productionDetailEnabled })
            await syncTelemetry()
        }
        await apply(true)
        const first = emitter.status().period!
        expect(first).toBeGreaterThan(0)
        await apply(false)
        await apply(true)
        expect(emitter.status().period).toBeGreaterThan(first)
        await apply(false)
    } finally {
        runtime.__dndicasEpicDiagnostics = before
    }
})
