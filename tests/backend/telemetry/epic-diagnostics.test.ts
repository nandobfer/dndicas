import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { dimensions, FRAME, limits, operations, stageOperation } from "@/features/campaigns/engine/diagnostic-catalog"
import { epicTarget } from "@/features/telemetry/server/diagnostic-target"
import { EpicDiagnostics } from "@/features/telemetry/server/epic-diagnostics"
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
    return Response.json({ success: true, data: { status: "accepted", batch: body.batch, receivedAt: new Date().toISOString() } })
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
const add = (emitter: EpicDiagnostics, series: Series[], from = Date.now(), to = from) => emitter.accept(series, { from, to }, telemetry.settings().sampleRate)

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
        { batch: id } = add(emitter, [light(3), { operation: FRAME, metric: "reused_area", dimensions: { ...by, engine: undefined! }, kind: "ratio", numerator: 1, denominator: 2 }])
    expect(add(emitter, [light(20)])).toEqual({ batch: id, accepted: 1, discarded: 0 })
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
        { batch: id } = add(emitter, [light(3)])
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
    add(emitter, [light(3)])
    send.mockImplementation(async () => new Response("<html>", { status: 200 }))
    await pass(emitter, 60_000)
    expect(emitter.status()).toMatchObject({ available: false, confirmed: [] })
})

it("lote recusado conta como perda no seguinte, e credencial recusada encerra", async () => {
    const emitter = create(),
        { batch: id } = add(emitter, [light(3), light(4)])
    send.mockImplementationOnce(refuse(422, "INVALID_BATCH"))
    await pass(emitter, 60_000)
    expect(emitter.status().lost).toEqual([id])
    add(emitter, [light(5)])
    await pass(emitter, 60_000)
    expect(sent[0].collection.discarded.transport).toBe(2)
    send.mockImplementation(refuse(410, "PUBLICATION_ENDED"))
    add(emitter, [light(5)])
    await pass(emitter, 60_000)
    expect(emitter.enabled).toBe(false)
    const calls = send.mock.calls.length
    await pass(emitter, 10 * 60_000)
    expect(send).toHaveBeenCalledTimes(calls)
})

it("passa do teto de séries sem crescer, e conta o que ficou de fora", async () => {
    const emitter = create()
    add(emitter, Array.from({ length: 230 }, (_, i) => observed({ operation: stageOperation("light"), metric: "duration", dimensions: { engine: `m${i}` } }, 1, limits.ms)))
    await pass(emitter, 60_000)
    expect(sent[0].measurements).toHaveLength(200)
    expect(sent[0].collection).toMatchObject({ received: 230, discarded: { limit: 30 } })
})

it("ao encerrar o processo, envia o que ainda não tinha saído; desligada, não guarda nem envia", async () => {
    const emitter = create()
    add(emitter, [light(3)])
    await vi.advanceTimersByTimeAsync(10_000)
    await emitter.close()
    expect(sent).toHaveLength(1)
    add(emitter, [light(3)])
    telemetry.configure({ enabled: false })
    await pass(emitter, 5 * 60_000)
    expect(sent).toHaveLength(1)
    telemetry.configure({ enabled: true })
    await pass(emitter, 5 * 60_000)
    expect(sent.slice(1).every(({ measurements }) => !measurements.length)).toBe(true)
})

it("diz por lote o que entrou: parte, nada, e o envio só confirma o que levou", async () => {
    const emitter = create(),
        many = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => observed({ operation: stageOperation("light"), metric: "duration", dimensions: { engine: `${prefix}${i}` } }, 1, limits.ms)),
        first = add(emitter, many("a", 190))
    expect(add(emitter, many("b", 15))).toEqual({ batch: first.batch, accepted: 10, discarded: 5 })
    expect(add(emitter, many("c", 3))).toEqual({ batch: null, accepted: 0, discarded: 3 })
    await pass(emitter, 60_000)
    expect(sent[0].collection).toMatchObject({ received: 208, discarded: { limit: 8 } })
    expect(emitter.status().confirmed).toEqual([first.batch])
})

it("o que foi observado antes da hora cheia vai na hora anterior, e o vencido não entra", async () => {
    const at = (time: string) => Date.parse(`2026-12-29T${time}.000Z`)
    vi.setSystemTime(at("17:58:30"))
    const emitter = create()
    await pass(emitter, 100_000)
    const before = add(emitter, [light(3)], at("17:59:35"), at("17:59:55")),
        after = add(emitter, [light(4)], at("18:00:05"))
    expect(after.batch).not.toBe(before.batch)
    expect(add(emitter, [light(5)], at("17:59:58")).batch).toBe(before.batch)
    expect(add(emitter, [light(6)], at("17:49:00"))).toEqual({ batch: null, accepted: 0, discarded: 1 })
    await pass(emitter, 65_000)
    const of = (id: string | null) => sent.find(({ batch }) => batch === id)!
    expect(of(before.batch)).toMatchObject({ window: { from: "2026-12-29T17:59:35.000Z", to: "2026-12-29T17:59:58.001Z" }, collection: { received: 2 }, measurements: [{ sum: 8 }] })
    expect(of(after.batch)).toMatchObject({ window: { from: "2026-12-29T18:00:00.000Z" }, collection: { received: 2, discarded: { expired: 1 } }, measurements: [{ sum: 4 }] })
    expect(sent.map(({ sequence }) => sequence)).toEqual(sent.map((_, i) => i + 1))
})

it("a coleta que se encerra avisa que se perdeu também o que ainda não tinha saído", async () => {
    const emitter = create()
    send.mockImplementation(refuse(410, "PUBLICATION_ENDED"))
    const { batch } = add(emitter, [light(3)])
    await pass(emitter, 60_000)
    expect(emitter.status()).toMatchObject({ enabled: false, lost: [batch], confirmed: [] })
    const other = create(),
        open = add(other, [light(3)])
    telemetry.configure({ enabled: false })
    await pass(other, 5_000)
    expect(other.status().lost).toEqual([open.batch])
})

it("desligada com um envio no ar, espera o desfecho dele e não tenta de novo", async () => {
    for (const [outcome, list] of [
        [accept, "confirmed"],
        [refuse(503, "STORAGE_UNAVAILABLE"), "lost"],
    ] as const) {
        telemetry.configure({ enabled: true })
        send.mockClear()
        const emitter = create(),
            { batch } = add(emitter, [light(3)])
        let release = () => {}
        send.mockImplementationOnce(async (url, init) => {
            await new Promise<void>((resolve) => (release = resolve))
            return outcome(url, init)
        })
        await pass(emitter, 60_000)
        const waiting = add(emitter, [light(4)])
        telemetry.configure({ enabled: false })
        await pass(emitter, 5_000)
        expect(emitter.status()).toMatchObject({ enabled: false, confirmed: [], lost: [waiting.batch] })
        release()
        await vi.advanceTimersByTimeAsync(0)
        expect(emitter.status()[list]).toContain(batch)
        expect(emitter.status()[list === "lost" ? "confirmed" : "lost"]).not.toContain(batch)
        await pass(emitter, 5 * 60_000)
        expect(send).toHaveBeenCalledTimes(1)
    }
})

it("religar a coleta antes da resposta não reenvia o que estava no ar, e os envios novos seguem", async () => {
    for (const [outcome, list] of [
        [refuse(503, "STORAGE_UNAVAILABLE"), "lost"],
        [accept, "confirmed"],
    ] as const) {
        telemetry.configure({ enabled: true })
        send.mockClear()
        const emitter = create(),
            { batch } = add(emitter, [light(3)]),
            posted = () => send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).batch as string)
        let release = () => {}
        send.mockImplementationOnce(async (url, init) => {
            await new Promise<void>((resolve) => (release = resolve))
            return outcome(url, init)
        })
        await pass(emitter, 60_000)
        telemetry.configure({ enabled: false })
        await pass(emitter, 5_000)
        telemetry.configure({ enabled: true })
        await pass(emitter, 5_000)
        release()
        await vi.advanceTimersByTimeAsync(0)
        expect(emitter.status()[list]).toEqual([batch])
        const next = add(emitter, [light(4)])
        await pass(emitter, 5 * 60_000)
        expect(posted().filter((id) => id === batch)).toHaveLength(1)
        expect(emitter.status().confirmed).toContain(next.batch)
    }
})

it("contrato de teste: nada do de produção aparece, e a espera pela publicação não é falha", async () => {
    const emitter = create(),
        { batch } = add(emitter, [light(3)])
    send.mockImplementationOnce(refuse(409, "PUBLICATION_PENDING"))
    await pass(emitter, 60_000)
    expect(emitter.status()).toMatchObject({ available: true, confirmed: [] })
    await pass(emitter, 10_000)
    expect(emitter.status().confirmed).toEqual([batch])
    expect(sent[0]).toMatchObject({ schema: "opex.test-telemetry", version: 1 })
    expect(sent[0]).not.toHaveProperty("release")
    for (const dimension of sent[0].dimensions) expect(Object.keys(dimension).sort()).toEqual(["comparable", "id", "label"])
})
