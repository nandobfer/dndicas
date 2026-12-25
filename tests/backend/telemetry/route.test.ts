import { beforeEach, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import type { TelemetryBatch } from "@nandobfer/integracoes/telemetria"
import { POST } from "@/app/api/telemetry/route"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { APP_VERSION } from "@/lib/config/version"
import { collect, published } from "./signals"

const m = vi.hoisted(() => ({ user: null as string | null }))
vi.mock("@/core/auth/server", () => ({ auth: async () => ({ userId: m.user }) }))

const signal = { operation: "campaigns.table.open", outcome: "ok", durationMs: 1500, sampleRate: 1 }
const batch = (over: object = {}) => ({ v: 1, id: crypto.randomUUID(), release: { version: APP_VERSION, buildId: null }, loss: { dropped: 0, failed: 0, refused: 0, sends: 0, sendMs: 0 }, signals: [signal], ...over }) as TelemetryBatch
const post = (body: unknown, headers: Record<string, string> = {}) =>
    POST(new NextRequest("http://localhost/api/telemetry", { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost", Host: "localhost", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }), { params: Promise.resolve({}) })
const opened = () => published("app_operation_duration_seconds_count", { operation: "campaigns.table.open", outcome: "ok" })

beforeEach(() => {
    m.user = crypto.randomUUID()
    collect()
})

it("aceita o lote de quem tem sessão e o conta uma vez, mesmo reenviado", async () => {
    const before = opened(),
        sent = batch()
    const first = await post(sent)
    expect(first.status).toBe(200)
    expect(first.headers.get("cache-control")).toBe("no-store")
    expect(await first.json()).toEqual({ enabled: true, sampleRate: 1, accepted: 1 })
    expect(await (await post(sent)).json()).toMatchObject({ accepted: 0 })
    expect(opened()).toBe(before + 1)
    expect(published("app_operation_release_total", { operation: "campaigns.table.open", outcome: "ok", release_age: "0" })).toBeGreaterThan(0)
    expect(telemetry.render()).not.toContain(m.user!)
})

it("a página de outra versão conta como versão antiga, sem publicar qual", async () => {
    await post(batch({ release: { version: "0.0.1", buildId: null } }))
    expect(published("app_operation_release_total", { operation: "campaigns.table.open", outcome: "ok", release_age: "other" })).toBe(1)
    expect(telemetry.render()).not.toContain("0.0.1")
})

it("recusa sem sessão, de outra origem, fora do esquema, grande demais ou em excesso", async () => {
    const before = opened()
    expect((await post(batch(), { Origin: "https://outro.example" })).status).toBe(403)
    expect((await post(batch({ signals: [{ ...signal, operation: "campanha secreta" }] }))).status).toBe(400)
    expect((await post(batch({ signals: [{ ...signal, campaignId: "507f1f77bcf86cd799439011" }] }))).status).toBe(400)
    expect((await post("{")).status).toBe(400)
    expect((await post("x".repeat(17 * 1024))).status).toBe(413)
    expect((await post(batch(), { "Content-Type": "text/plain" })).status).toBe(415)
    for (let i = 0; i < 40; i++) await post("{")
    expect((await post(batch())).status).toBe(429)
    m.user = null
    expect((await post(batch())).status).toBe(401)
    expect(opened()).toBe(before)
    expect(telemetry.render()).not.toMatch(/secreta|507f1f77/)
})

it("desligada, avisa o navegador e não conta", async () => {
    const before = opened()
    telemetry.configure({ enabled: false })
    expect(await (await post(batch())).json()).toMatchObject({ enabled: false, accepted: 0 })
    collect()
    expect(opened()).toBe(before)
})
