/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { DiagnosticCollection } from "@/features/campaigns/engine/diagnostic-transport"
import { lotSchema, type CollectionReply, type Lot } from "@/features/campaigns/engine/diagnostic-contract"
import type { FrameRecord } from "@/features/campaigns/engine/frame-profiler"

const record: FrameRecord = {
    activity: "tokens",
    complexity: "medium",
    quality: "high",
    scene: 7,
    waited: 2,
    draw: 12,
    spent: new Map([["light", 5], ["checks", 4], ["other", 3]]),
    bridge: new Map([["light", { calls: 2, input: 1, call: 2, output: 1, sent: 100, received: 200 }]]),
    kinds: { light: "rust", compose: "rust" },
    interval: 120,
    surfaces: [{ full: false, area: 100, reused: 60, regions: 1 }] as unknown as FrameRecord["surfaces"],
}
const reply = (over: Partial<CollectionReply> = {}): CollectionReply => ({ enabled: true, publication: "pub", available: true, batch: null, confirmed: [], lost: [], ...over })
const send = vi.fn<typeof fetch>()
const answer = (over: Partial<CollectionReply> = {}) => async () => Response.json({ success: true, data: reply(over) })
const posts = () => send.mock.calls.filter(([, init]) => init?.method === "POST").map(([, init]) => JSON.parse(String(init!.body)) as Lot)
let collection: DiagnosticCollection, stop: () => void
const start = async (settings = { enabled: true, sampleRate: 1 }) => {
    stop = collection.start("c1", settings)
    await vi.advanceTimersByTimeAsync(0)
}

beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal("fetch", send)
    send.mockReset().mockImplementation(answer())
    collection = new DiagnosticCollection()
    stop = () => {}
})
afterEach(() => {
    stop()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})

it("junta os quadros de um minuto em um envio, com o que o servidor aceita e sem dizer a cena", async () => {
    await start()
    for (let i = 0; i < 100; i++) collection.window.frame(record)
    expect(posts()).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(60_000)
    const [lot] = posts()
    expect(lotSchema.safeParse(lot).success).toBe(true)
    const of = (operation: string, metric: string) => lot.series.find((each) => each.operation === operation && each.metric === metric)
    expect(of("campaigns.table.frame", "draw")).toMatchObject({ count: 100, sum: 1200 })
    expect(of("campaigns.table.frame", "work")).toMatchObject({ sum: 800, dimensions: { engine: "rust" } })
    expect(of("campaigns.table.frame", "pauses")).toMatchObject({ total: 100 })
    expect(of("campaigns.table.frame", "reused_area")).toMatchObject({ numerator: 6000, denominator: 10000 })
    expect(of("campaigns.table.frame.light", "wasm_sent")).toMatchObject({ total: 10000 })
    expect(JSON.stringify(lot)).not.toMatch(/scene|c1/)
})

it("só diz que o Opex recebeu depois da confirmação dele", async () => {
    await start()
    collection.window.frame(record)
    send.mockImplementation(answer({ batch: "e1" }))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(collection.snapshot()).toMatchObject({ phase: "on", waiting: true, confirmedAt: null })
    send.mockImplementation(answer({ confirmed: ["e1"] }))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(collection.snapshot()).toMatchObject({ waiting: false, confirmedAt: expect.any(Number) })
    const calls = send.mock.calls.length
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(send).toHaveBeenCalledTimes(calls)
})

it("tenta três vezes o mesmo lote e conta a perda", async () => {
    await start()
    collection.window.frame(record)
    send.mockRejectedValue(new Error("rede"))
    await vi.advanceTimersByTimeAsync(60_000 + 25_000)
    const tries = posts()
    expect(tries).toHaveLength(3)
    expect(new Set(tries.map(({ id }) => id)).size).toBe(1)
    expect(collection.snapshot()).toMatchObject({ failing: true, waiting: false })
    expect(collection.snapshot().lost).toBeGreaterThan(0)
})

it("desligada, fora do sorteio ou em outro ambiente, não guarda nem envia quadros", async () => {
    await start({ enabled: false, sampleRate: 1 })
    expect(send).not.toHaveBeenCalled()
    vi.spyOn(Math, "random").mockReturnValue(0.9)
    await start({ enabled: true, sampleRate: 0.5 })
    expect(collection.snapshot().phase).toBe("unsampled")
    expect(send).not.toHaveBeenCalled()
    send.mockImplementation(answer({ enabled: false, publication: null }))
    await start()
    expect(collection.snapshot().phase).toBe("off")
    collection.window.frame(record)
    expect(collection.window.take()).toEqual([])
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(send).toHaveBeenCalledTimes(1)
})

it("página aberta antes de outra publicação para de enviar", async () => {
    await start()
    collection.window.frame(record)
    send.mockImplementation(async () => Response.json({ success: false }, { status: 409 }))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(collection.snapshot()).toMatchObject({ phase: "stale", waiting: false })
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(posts()).toHaveLength(1)
})

it("ao sair da mesa, envia o que sobrou", async () => {
    await start()
    collection.window.frame(record)
    stop()
    expect(posts()).toHaveLength(1)
    expect(send.mock.lastCall![1]).toMatchObject({ keepalive: true })
})
