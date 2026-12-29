import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { dimensions, FRAME, limits, operations, stageOperation } from "@/features/campaigns/engine/diagnostic-catalog"
import { EpicDiagnostics, epicTarget } from "@/features/telemetry/server/epic-diagnostics"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { observed, type Series } from "@/features/telemetry/series"
import empty from "../../fixtures/opex-test-telemetry/v1/empty.json"
import valid from "../../fixtures/opex-test-telemetry/v1/valid.json"

const env = {
    NODE_ENV: "production",
    OPEX_PREVIEW: "1",
    OPEX_PREVIEW_URL: "https://dnd-189.example",
    COMPOSE_PROJECT_NAME: "opex-dnd-189",
    OPEX_TELEMETRY_URL: "https://opex.example/api/v1/test-telemetry/batches",
    OPEX_TELEMETRY_TOKEN: "mt_pub_abc123.segredo-da-publicacao",
    OPEX_TELEMETRY_VERSION: "1",
}
type Sent = Omit<typeof valid, "measurements"> & { measurements: Record<string, unknown>[] }
const by = { engine: "rust", gesture: "camera", complexity: "medium", quality: "high", platform: "browser" }
const light = (ms: number): Series => observed({ operation: stageOperation("light"), metric: "duration", dimensions: by }, ms, limits.ms)
const sent: Sent[] = []
const send = vi.fn<typeof fetch>()
const accept = async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Sent
    sent.push(body)
    return Response.json({ success: true, data: { status: "accepted", batch: body.batch } })
}
const refuse = (status: number, code: string, headers: Record<string, string> = {}) => async () => Response.json({ success: false, code }, { status, headers })
/** O relógio anda como no processo: um ciclo a cada 5 s. */
async function pass(emitter: EpicDiagnostics, ms: number) {
    for (let at = 0; at < ms; at += 5_000) {
        await vi.advanceTimersByTimeAsync(5_000)
        emitter.tick()
        await vi.advanceTimersByTimeAsync(0)
    }
}
const create = () => new EpicDiagnostics(epicTarget(env)!)

beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-29T18:04:00.000Z") })
    vi.stubGlobal("fetch", send)
    send.mockReset().mockImplementation(accept)
    sent.length = 0
    telemetry.configure({ enabled: true, sampleRate: 1 })
})
afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    telemetry.configure({ enabled: false, sampleRate: 1 })
})

it("só há destino no ambiente de teste do épico, e a publicação não revela a credencial", () => {
    const target = epicTarget(env)!
    expect(target.publication).toMatch(/^[0-9a-f]{16}$/)
    expect(epicTarget({ ...env, OPEX_TELEMETRY_TOKEN: "mt_pub_outra.segredo" })!.publication).not.toBe(target.publication)
    for (const change of [
        { OPEX_TELEMETRY_URL: undefined, OPEX_TELEMETRY_TOKEN: undefined, OPEX_TELEMETRY_VERSION: undefined },
        { OPEX_TELEMETRY_VERSION: "2" },
        { OPEX_TELEMETRY_TOKEN: "outra-coisa" },
        { OPEX_TELEMETRY_URL: "http://opex.example/x" },
        { OPEX_PREVIEW: undefined, OPEX_PREVIEW_URL: undefined, COMPOSE_PROJECT_NAME: "dndicas", NEXT_PUBLIC_APP_URL: "https://dndicas.com.br" },
    ])
        expect(epicTarget({ ...env, ...change })).toBeNull()
})

it("os nomes do catálogo cabem no contrato", () => {
    for (const [id, { label, parent, metrics }] of operations) {
        expect(id).toMatch(/^[a-z0-9][a-z0-9_.-]{0,79}$/)
        expect(label.length).toBeLessThanOrEqual(60)
        if (parent) expect(operations.has(parent)).toBe(true)
        for (const [metric, { by: used }] of Object.entries(metrics)) {
            expect(metric).toMatch(/^[a-z0-9][a-z0-9_-]{0,39}$/)
            expect(used.length).toBeLessThanOrEqual(6)
        }
    }
    expect(Object.keys(dimensions).length).toBeLessThanOrEqual(8)
    for (const { values } of Object.values(dimensions)) expect(values.length).toBeLessThanOrEqual(20)
    for (const each of Object.values(limits)) expect(each.length).toBeLessThanOrEqual(24)
})

it("soma os lotes de um minuto num envio só, no formato do exemplo do Opex", async () => {
    const emitter = create(),
        id = emitter.accept([light(3), { operation: FRAME, metric: "reused_area", dimensions: { ...by, engine: undefined! }, kind: "ratio", numerator: 1, denominator: 2 }])
    expect(emitter.accept([light(20)])).toBe(id)
    await pass(emitter, 60_000)
    expect(send).toHaveBeenCalledTimes(1)
    const [url, init] = send.mock.calls[0]
    expect(url).toBe(env.OPEX_TELEMETRY_URL)
    expect(init?.headers).toMatchObject({ Authorization: `Bearer ${env.OPEX_TELEMETRY_TOKEN}` })
    expect(String(init?.body)).not.toContain("segredo")
    const [body] = sent
    expect(Object.keys(body).sort()).toEqual(Object.keys(valid).sort())
    expect(Object.keys(body.collection)).toEqual(Object.keys(valid.collection))
    expect(body).toMatchObject({ batch: id, sequence: 1, window: { from: "2026-12-29T18:04:00.000Z", to: "2026-12-29T18:05:00.000Z" }, collection: { received: 3 } })
    expect(body.operations.map((each) => each.id).sort()).toEqual([FRAME, stageOperation("light")])
    const measured = body.measurements[0]
    expect(measured).toMatchObject({ kind: "distribution", unit: "ms", count: 2, sum: 23, min: 3, max: 20, limits: [...limits.ms] })
    expect((measured.buckets as number[]).length).toBe(limits.ms.length + 1)
    expect(emitter.status().confirmed).toEqual([id])
})

it("sem uso, avisa que está no ar em janelas contínuas que não atravessam a hora", async () => {
    vi.setSystemTime(new Date("2026-12-29T18:57:00.000Z"))
    const emitter = create()
    await pass(emitter, 12 * 60_000)
    expect(sent.length).toBeGreaterThanOrEqual(3)
    expect(sent[0].measurements).toEqual(empty.measurements)
    sent.forEach(({ window: { from, to }, sequence }, i) => {
        expect(sequence).toBe(i + 1)
        if (i) expect(from).toBe(sent[i - 1].window.to)
        expect(Date.parse(to) - Date.parse(from)).toBeLessThanOrEqual(5 * 60_000)
        expect(Math.floor(Date.parse(from) / 3_600_000)).toBe(Math.floor((Date.parse(to) - 1) / 3_600_000))
    })
})

it("falha temporária reenvia o mesmo lote, respeitando a espera pedida", async () => {
    const emitter = create(),
        id = emitter.accept([light(3)])
    send.mockImplementationOnce(refuse(429, "RATE_LIMITED", { "Retry-After": "30" })).mockRejectedValueOnce(new Error("rede"))
    await pass(emitter, 60_000)
    expect(emitter.status()).toMatchObject({ available: false, confirmed: [] })
    await pass(emitter, 25_000)
    expect(send).toHaveBeenCalledTimes(1)
    await pass(emitter, 60_000)
    expect(send.mock.calls[1][1]?.body).toBe(send.mock.calls[0][1]?.body)
    expect(send.mock.calls[2][1]?.body).toBe(send.mock.calls[0][1]?.body)
    expect(emitter.status()).toMatchObject({ available: true, confirmed: [id] })
})

it("um 200 que não é do Opex não confirma nada", async () => {
    const emitter = create()
    emitter.accept([light(3)])
    send.mockImplementation(async () => new Response("<html>", { status: 200 }))
    await pass(emitter, 60_000)
    expect(emitter.status()).toMatchObject({ available: false, confirmed: [] })
})

it("lote recusado conta como perda no seguinte, e credencial recusada encerra", async () => {
    const emitter = create(),
        id = emitter.accept([light(3), light(4)])
    send.mockImplementationOnce(refuse(422, "INVALID_BATCH"))
    await pass(emitter, 60_000)
    expect(emitter.status().lost).toEqual([id])
    emitter.accept([light(5)])
    await pass(emitter, 60_000)
    expect(sent[0].collection.discarded.transport).toBe(2)
    send.mockImplementation(refuse(410, "PUBLICATION_ENDED"))
    emitter.accept([light(5)])
    await pass(emitter, 60_000)
    expect(emitter.enabled).toBe(false)
    const calls = send.mock.calls.length
    await pass(emitter, 10 * 60_000)
    expect(send).toHaveBeenCalledTimes(calls)
})

it("passa do teto de séries sem crescer, e conta o que ficou de fora", async () => {
    const emitter = create()
    emitter.accept(Array.from({ length: 230 }, (_, i) => observed({ operation: stageOperation("light"), metric: "duration", dimensions: { engine: `m${i}` } }, 1, limits.ms)))
    await pass(emitter, 60_000)
    expect(sent[0].measurements).toHaveLength(200)
    expect(sent[0].collection).toMatchObject({ received: 230, discarded: { limit: 30 } })
})

it("ao encerrar o processo, envia o que ainda não tinha saído; desligada, não guarda nem envia", async () => {
    const emitter = create()
    emitter.accept([light(3)])
    await vi.advanceTimersByTimeAsync(10_000)
    await emitter.close()
    expect(sent).toHaveLength(1)
    emitter.accept([light(3)])
    telemetry.configure({ enabled: false })
    await pass(emitter, 5 * 60_000)
    expect(sent).toHaveLength(1)
    telemetry.configure({ enabled: true })
    await pass(emitter, 5 * 60_000)
    expect(sent.slice(1).every(({ measurements }) => !measurements.length)).toBe(true)
})
