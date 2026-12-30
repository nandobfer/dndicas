/** @vitest-environment happy-dom */
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { DiagnosticsCollection } from "@/features/campaigns/components/table/DiagnosticsCollection"
import type { FramesReport } from "@/features/campaigns/engine/frame-samples"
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
const GENERATION = "5b0c8f0e-6a53-4c0e-9d57-0d3f1f1b7a01",
    RESTARTED = "5b0c8f0e-6a53-4c0e-9d57-0d3f1f1b7a02"
const reply = (over: Partial<CollectionReply> = {}): CollectionReply => ({ result: null, enabled: true, publication: "pub", generation: GENERATION, period: 0, rates: [1, 0.5], available: true, now: Date.now(), batch: null, accepted: 0, discarded: 0, confirmed: [], lost: [], ...over })
const send = vi.fn<typeof fetch>()
const answer = (over: Partial<CollectionReply> = {}) => async (_url?: unknown, init?: RequestInit) => Response.json({ success: true, data: reply({ result: init?.method === "POST" ? "received" : null, ...over }) })
const posts = () => send.mock.calls.filter(([, init]) => init?.method === "POST").map(([, init]) => JSON.parse(String(init!.body)) as Lot)
const amount = ({ series }: Lot) => series.reduce((sum, each) => sum + (each.kind === "distribution" ? each.count : 1), 0)
const CAMPAIGN = "campanha-do-teste"
let collection: DiagnosticCollection, stop: () => void
const start = async (settings: { enabled?: boolean; sampleRate?: number; publication?: string | null } = {}) => {
    stop = collection.start(CAMPAIGN, { enabled: true, sampleRate: 1, publication: "pub", ...settings })
    await vi.advanceTimersByTimeAsync(0)
}

beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-29T17:30:00.000Z") })
    vi.stubGlobal("fetch", send)
    send.mockReset().mockImplementation(answer())
    collection = new DiagnosticCollection()
    stop = () => {}
})
const signal = (name: "doNotTrack" | "globalPrivacyControl", value: unknown) => Object.defineProperty(navigator, name, { configurable: true, value })
afterEach(() => {
    signal("doNotTrack", null)
    signal("globalPrivacyControl", undefined)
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
    expect(Object.keys(lot).sort()).toEqual(["generation", "id", "period", "publication", "release", "sampling", "series", "version", "window"])
    for (const { dimensions } of lot.series) for (const name of Object.keys(dimensions)) expect(["engine", "gesture", "complexity", "quality", "platform"]).toContain(name)
    expect(JSON.stringify(lot)).not.toContain(CAMPAIGN)
})

it("só diz que o Opex recebeu depois da confirmação dele", async () => {
    await start()
    collection.window.frame(record)
    send.mockImplementation(answer({ batch: "e1", accepted: 5 }))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(collection.snapshot()).toMatchObject({ phase: "on", waiting: true, confirmedAt: null })
    send.mockImplementation(answer({ confirmed: ["e1"] }))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(collection.snapshot()).toMatchObject({ waiting: false, confirmedAt: expect.any(Number) })
    const calls = send.mock.calls.length
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(send).toHaveBeenCalledTimes(calls)
})

it.each([
    ["a rede cai, e o servidor pode ter somado", "unknown", async () => Promise.reject(new Error("rede"))],
    ["o servidor falha no meio", "unknown", async () => new Response(null, { status: 502 })],
    ["o servidor recusa antes de somar", "lost", async () => Response.json({ success: false, code: "DIAGNOSTICS_FULL" }, { status: 429 })],
] as const)("tenta três vezes o mesmo lote; quando %s, conta em %s", async (_when, outcome, failure) => {
    await start()
    collection.window.frame(record)
    send.mockImplementation(failure)
    await vi.advanceTimersByTimeAsync(60_000 + 25_000)
    const tries = posts()
    expect(tries).toHaveLength(3)
    expect(new Set(tries.map(({ id }) => id)).size).toBe(1)
    expect(collection.snapshot()).toMatchObject({ failing: true, waiting: false, lost: 0, unknown: 0, [outcome]: amount(tries[0]) })
})

it("desligada, fora do sorteio ou em outro ambiente, não guarda nem envia quadros", async () => {
    await start({ enabled: false })
    await start({ publication: null })
    expect(send).not.toHaveBeenCalled()
    vi.spyOn(Math, "random").mockReturnValue(0.9)
    await start({ sampleRate: 0.5 })
    expect(collection.snapshot().phase).toBe("unsampled")
    expect(send).not.toHaveBeenCalled()
    send.mockImplementation(answer({ enabled: false, publication: null }))
    vi.mocked(Math.random).mockRestore()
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
    send.mockImplementation(async () => Response.json({ success: false, code: "DIAGNOSTICS_STALE" }, { status: 409 }))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(collection.snapshot()).toMatchObject({ phase: "stale", waiting: false, lost: expect.any(Number) })
    expect(collection.snapshot().lost).toBeGreaterThan(0)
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

it("a primeira resposta vir de outra publicação já impede o envio, mesmo com a mesma versão do aplicativo", async () => {
    send.mockImplementation(answer({ publication: "pub-b" }))
    await start({ publication: "pub-a" })
    collection.window.frame(record)
    expect(collection.snapshot().phase).toBe("stale")
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(send).toHaveBeenCalledTimes(1)
})

it("o que o servidor não aceitou conta como perda e não é confirmado", async () => {
    await start()
    collection.window.frame(record)
    send.mockImplementation(async (_url, init) => Response.json({ success: true, data: reply({ discarded: init?.method === "POST" ? 7 : 0 }) }))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(collection.snapshot()).toMatchObject({ waiting: false, confirmedAt: null, lost: 7 })
    collection.window.frame(record)
    send.mockImplementation(answer({ batch: "e1", accepted: 5, discarded: 2 }))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(collection.snapshot()).toMatchObject({ waiting: true, confirmedAt: null, lost: 9 })
    send.mockImplementation(answer({ confirmed: ["e1"] }))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(collection.snapshot()).toMatchObject({ waiting: false, confirmedAt: expect.any(Number), lost: 9 })
})

it("a recusa posterior do Opex soma à perda o que tinha sido aceito, também quando ela encerra a coleta", async () => {
    for (const enabled of [true, false]) {
        await start()
        collection.window.frame(record)
        send.mockImplementation(answer({ batch: "e1", accepted: 5, discarded: 2 }))
        await vi.advanceTimersByTimeAsync(60_000)
        send.mockImplementation(answer({ lost: ["e1"], enabled }))
        await vi.advanceTimersByTimeAsync(60_000)
        expect(collection.snapshot()).toMatchObject({ phase: enabled ? "on" : "off", waiting: false, confirmedAt: null, lost: 7 })
        stop()
        send.mockImplementation(answer())
    }
})

it("na virada da hora separa a amostra, e o reenvio mantém o intervalo", async () => {
    vi.setSystemTime(new Date("2026-12-29T17:59:30.000Z"))
    await start()
    await vi.advanceTimersByTimeAsync(5_000)
    collection.window.frame(record)
    await vi.advanceTimersByTimeAsync(20_000)
    collection.window.frame(record)
    await vi.advanceTimersByTimeAsync(10_000)
    collection.window.frame(record)
    send.mockRejectedValueOnce(new Error("rede"))
    await vi.advanceTimersByTimeAsync(25_000 + 5_000)
    const all = posts(),
        at = (time: string) => Date.parse(`2026-12-29T${time}.000Z`)
    expect(all).toHaveLength(3)
    expect(all[0].window).toEqual({ from: at("17:59:35"), to: at("17:59:55") })
    expect(all[1].window).toEqual({ from: at("18:00:05"), to: at("18:00:05") })
    expect(amount(all[0])).toBeGreaterThan(amount(all[1]))
    expect(all[2]).toEqual(all[0])
    for (const lot of all) expect(lotSchema.safeParse(lot).success).toBe(true)
})

it("data as observações pelo relógio do servidor, inclusive as anteriores à primeira resposta", async () => {
    const server = Date.parse("2026-12-29T18:10:00.000Z"),
        local = Date.now()
    send.mockImplementation(async () => Response.json({ success: true, data: reply({ now: server + Date.now() - local }) }))
    stop = collection.start(CAMPAIGN, { enabled: true, sampleRate: 1, publication: "pub" })
    collection.window.frame(record)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(posts()[0].window).toEqual({ from: server, to: server })
})

it("sem resposta do servidor, descarta o que venceu e conta a perda", async () => {
    send.mockRejectedValue(new Error("rede"))
    await start()
    collection.window.frame(record)
    await vi.advanceTimersByTimeAsync(7 * 60_000)
    expect(posts()).toHaveLength(0)
    expect(collection.snapshot().lost).toBeGreaterThan(0)
})

it("resposta demorada na virada da hora não leva medições para a hora anterior: o que é incerto vira perda", async () => {
    const at = (time: string) => Date.parse(`2026-12-29T${time}.000Z`)
    vi.setSystemTime(at("17:59:58"))
    send.mockImplementationOnce(async () => {
        const data = reply()
        await new Promise((resolve) => setTimeout(resolve, 4_000))
        return Response.json({ success: true, data })
    })
    await start()
    await vi.advanceTimersByTimeAsync(5_000)
    // 18:00:03 nos dois relógios, mas pela resposta pode ser de 17:59:59 a 18:00:03.
    collection.window.frame(record)
    await vi.advanceTimersByTimeAsync(5_000)
    collection.window.frame(record)
    await vi.advanceTimersByTimeAsync(50_000)
    const [lot] = posts()
    expect(lot.window.from).toBeGreaterThanOrEqual(at("18:00:00"))
    expect(lot.series.find(({ metric }) => metric === "draw")).toMatchObject({ count: 1 })
    expect(lot.series.find(({ metric }) => metric === "lost")).toMatchObject({ total: collection.snapshot().lost })
    expect(collection.snapshot().lost).toBeGreaterThan(0)
    // A resposta rápida seguinte desfaz a incerteza.
    collection.window.frame(record)
    const now = Date.now()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(posts()[1].window).toEqual({ from: now, to: now })
})

it("a amostra anterior à primeira resposta que pode ser de duas horas não é enviada", async () => {
    vi.setSystemTime(new Date("2026-12-29T17:59:59.000Z"))
    send.mockImplementationOnce(async () => {
        await new Promise((resolve) => setTimeout(resolve, 4_000))
        return Response.json({ success: true, data: reply() })
    })
    await start()
    collection.window.frame(record)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(posts()[0].series.map(({ metric }) => metric)).toEqual(["lost"])
    expect(collection.snapshot().lost).toBeGreaterThan(0)
})

it("coleta desligada com envio no ar: para de medir e espera o desfecho antes de encerrar", async () => {
    await start()
    collection.window.frame(record)
    send.mockImplementation(answer({ batch: "e1", accepted: 5 }))
    await vi.advanceTimersByTimeAsync(60_000)
    send.mockImplementation(answer({ enabled: false }))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(collection.snapshot()).toMatchObject({ phase: "off", waiting: true, confirmedAt: null, lost: 0 })
    collection.window.frame(record)
    expect(collection.window.take()).toEqual([])
    send.mockImplementation(answer({ enabled: false, confirmed: ["e1"] }))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(collection.snapshot()).toMatchObject({ phase: "off", waiting: false, confirmedAt: expect.any(Number), lost: 0 })
    expect(posts()).toHaveLength(1)
    // Desligada também na página, não há mais o que perguntar.
    collection.halt()
    const calls = send.mock.calls.length
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(send).toHaveBeenCalledTimes(calls)
})

it("coleta desligada com um POST que nunca responde: encerra no prazo e diz que o desfecho é desconhecido", async () => {
    await start()
    collection.window.frame(record)
    let late: (response: Response) => void = () => {}
    send.mockImplementation(async (url, init) => (init?.method === "POST" ? new Promise<Response>((resolve) => (late = resolve)) : answer({ enabled: false })()))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(collection.snapshot()).toMatchObject({ phase: "on", unknown: 0 })
    collection.halt()
    await vi.advanceTimersByTimeAsync(19_000)
    expect(collection.snapshot()).toMatchObject({ phase: "off", waiting: true, unknown: 0 })
    await vi.advanceTimersByTimeAsync(1_000)
    const sent = amount(posts()[0]),
        calls = send.mock.calls.length
    expect(collection.snapshot()).toMatchObject({ phase: "off", waiting: false, confirmedAt: null, lost: 0, unknown: expect.any(Number) })
    expect(collection.snapshot().unknown).toBeGreaterThanOrEqual(sent)
    const end = collection.snapshot()
    late(Response.json({ success: true, data: reply({ batch: "e1", accepted: 5 }) }))
    await vi.advanceTimersByTimeAsync(25 * 60_000)
    expect(send).toHaveBeenCalledTimes(calls)
    expect(collection.snapshot()).toEqual(end)
})

it("o POST pendurado não impede de saber o desfecho dos outros envios, e a confirmação que não vem também tem prazo", async () => {
    await start()
    collection.window.frame(record)
    send.mockImplementation(answer({ batch: "e1", accepted: 5 }))
    await vi.advanceTimersByTimeAsync(60_000)
    collection.window.frame(record)
    send.mockImplementation(async (url, init) => (init?.method === "POST" ? new Promise<Response>(() => {}) : answer({ enabled: false })()))
    await vi.advanceTimersByTimeAsync(3 * 60_000)
    const { unknown } = collection.snapshot()
    expect(unknown).toBeGreaterThan(0)
    expect(collection.snapshot()).toMatchObject({ phase: "off", waiting: true })
    await vi.advanceTimersByTimeAsync(20 * 60_000)
    expect(collection.snapshot()).toMatchObject({ waiting: false, lost: 0, unknown: unknown + 5 })
    expect(new Set(posts().map(({ id }) => id)).size).toBe(2)
})

it.each([["doNotTrack", "1"], ["globalPrivacyControl", true]] as const)("%s ligado no meio da mesa apaga o que falta e impede envio, consulta e nova tentativa", async (name, value) => {
    await start()
    collection.window.frame(record)
    send.mockRejectedValue(new Error("rede"))
    await vi.advanceTimersByTimeAsync(60_000)
    const calls = send.mock.calls.length
    signal(name, value)
    collection.window.frame(record)
    // Vencem a nova tentativa e o minuto seguinte.
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(collection.snapshot()).toMatchObject({ phase: "off", waiting: false })
    collection.window.frame(record)
    expect(collection.window.take()).toEqual([])
    window.dispatchEvent(new Event("pagehide"))
    stop()
    await start()
    expect(send).toHaveBeenCalledTimes(calls)
})

it("ocultar a aba, fechar a página e sair da mesa entregam a mesma janela uma vez só", async () => {
    await start()
    collection.window.frame(record)
    Object.defineProperty(document, "hidden", { configurable: true, value: true })
    document.dispatchEvent(new Event("visibilitychange"))
    window.dispatchEvent(new Event("pagehide"))
    stop()
    Reflect.deleteProperty(document, "hidden")
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(posts()).toHaveLength(1)
    expect(posts()[0].series.find(({ metric }) => metric === "draw")).toMatchObject({ count: 1 })
})

it("a resposta atrasada de uma mesa que já fechou não muda a seguinte", async () => {
    await start()
    collection.window.frame(record)
    let late: (response: Response) => void = () => {}
    send.mockImplementation(async (_url, init) => (init?.method === "POST" ? new Promise<Response>((resolve) => (late = resolve)) : answer()()))
    stop()
    await start()
    const before = collection.snapshot()
    late(Response.json({ success: false, code: "DIAGNOSTICS_STALE" }, { status: 409 }))
    await vi.advanceTimersByTimeAsync(0)
    expect(collection.snapshot()).toEqual(before)
    expect(before.phase).toBe("on")
})

it("conflito descarta só aquele lote, e a coleta segue", async () => {
    await start()
    collection.window.frame(record)
    send.mockImplementationOnce(async () => Response.json({ success: false, code: "DIAGNOSTICS_CONFLICT" }, { status: 409 }))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(collection.snapshot()).toMatchObject({ phase: "on", waiting: false })
    expect(collection.snapshot().lost).toBeGreaterThan(0)
    collection.window.frame(record)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(posts()).toHaveLength(2)
})

it("desligada no servidor, só pergunta uma vez por minuto; religada, volta a medir na mesma mesa e com o mesmo sorteio", async () => {
    const draw = vi.spyOn(Math, "random").mockReturnValue(0.1)
    send.mockImplementation(answer({ enabled: false }))
    stop = collection.start(CAMPAIGN, { enabled: true, sampleRate: 0.5, publication: "pub" })
    // Medido antes de saber que está desligada: não era para ir.
    collection.window.frame(record)
    await vi.advanceTimersByTimeAsync(0)
    expect(collection.snapshot()).toMatchObject({ phase: "off", waiting: false, lost: 0, unknown: 0 })
    collection.window.frame(record)
    await vi.advanceTimersByTimeAsync(3 * 60_000)
    collection.window.frame(record)
    document.dispatchEvent(new Event("visibilitychange"))
    window.dispatchEvent(new Event("pagehide"))
    expect(send).toHaveBeenCalledTimes(4)
    expect(posts()).toHaveLength(0)

    send.mockImplementation(answer())
    await vi.advanceTimersByTimeAsync(60_000)
    expect(collection.snapshot()).toMatchObject({ phase: "on", lost: 0 })
    const now = Date.now()
    collection.window.frame(record)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(posts()).toHaveLength(1)
    expect(posts()[0].window).toEqual({ from: now, to: now })
    expect(posts()[0].series.find(({ metric }) => metric === "draw")).toMatchObject({ count: 1 })
    expect(draw).toHaveBeenCalledTimes(1)
})

it("desligada entre a medição e o envio, conta a perda uma vez só, e religar não a leva junto", async () => {
    await start()
    collection.window.frame(record)
    send.mockImplementation(async (_url, init) => answer({ enabled: false, result: init?.method === "POST" ? "refused" : null })())
    await vi.advanceTimersByTimeAsync(60_000)
    const lost = amount(posts()[0])
    expect(collection.snapshot()).toMatchObject({ phase: "off", waiting: false, lost, unknown: 0 })
    await vi.advanceTimersByTimeAsync(2 * 60_000)
    send.mockImplementation(answer())
    await vi.advanceTimersByTimeAsync(3 * 60_000)
    expect(collection.snapshot()).toMatchObject({ phase: "on", lost, unknown: 0 })
    expect(posts()).toHaveLength(1)
})

it("desligada com um lote esperando nova tentativa: vale a resposta do servidor, que não tinha somado nenhum", async () => {
    await start()
    collection.window.frame(record)
    send.mockRejectedValueOnce(new Error("rede"))
    await vi.advanceTimersByTimeAsync(60_000)
    // Outra resposta avisa do desligamento antes da nova tentativa.
    collection.window.frame(record)
    send.mockImplementation(async (_url, init) => answer({ enabled: false, result: init?.method === "POST" ? "refused" : null })())
    Object.defineProperty(document, "hidden", { configurable: true, value: true })
    await vi.advanceTimersByTimeAsync(4_000)
    document.dispatchEvent(new Event("visibilitychange"))
    Reflect.deleteProperty(document, "hidden")
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    const { lost, unknown } = collection.snapshot()
    // Os dois saíram ao ocultar a aba, e o servidor disse que nenhum entrou.
    expect(lost).toBe(amount(posts()[0]) + amount(posts()[2]))
    expect(unknown).toBe(0)
    expect(posts()).toHaveLength(3)
})

it("o servidor reiniciou: o reenvio mantém a geração e fica com desfecho desconhecido, e os lotes novos usam a nova", async () => {
    await start()
    collection.window.frame(record)
    send.mockImplementation(answer({ batch: "e1", accepted: 5 }))
    await vi.advanceTimersByTimeAsync(60_000)
    collection.window.frame(record)
    send.mockRejectedValueOnce(new Error("rede"))
    send.mockImplementation(async (_url, init) => answer({ generation: RESTARTED, result: init?.method === "POST" ? ((JSON.parse(String(init.body)) as Lot).generation === RESTARTED ? "received" : "unknown") : null })())
    await vi.advanceTimersByTimeAsync(60_000 + 5_000)
    const [, second, again] = posts()
    expect(again).toEqual(second)
    // Os 5 que esperavam a confirmação eram do processo anterior.
    expect(collection.snapshot()).toMatchObject({ phase: "on", waiting: false, confirmedAt: null, lost: 0, unknown: 5 + amount(second) })
    collection.window.frame(record)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(posts().at(-1)).toMatchObject({ generation: RESTARTED })
    expect(posts()).toHaveLength(4)
})

it("a resposta atrasada não religa a coleta nem traz de volta a geração anterior", async () => {
    await start()
    collection.window.frame(record)
    send.mockImplementation(answer({ batch: "e1", accepted: 5 }))
    await vi.advanceTimersByTimeAsync(60_000 + 50_000)
    collection.window.frame(record)
    let late: (response: Response) => void = () => {}
    send.mockImplementation(async (_url, init) => (init?.method === "POST" ? new Promise<Response>((resolve) => (late = resolve)) : answer({ enabled: false, period: null, generation: RESTARTED })()))
    window.dispatchEvent(new Event("pagehide"))
    // A consulta feita depois responde antes.
    await vi.advanceTimersByTimeAsync(10_000)
    expect(collection.snapshot()).toMatchObject({ phase: "off", waiting: true, unknown: 5 })
    late(Response.json({ success: true, data: reply({ result: "received", batch: "e2", accepted: 3 }) }))
    await vi.advanceTimersByTimeAsync(0)
    expect(collection.snapshot()).toMatchObject({ phase: "off", waiting: false, unknown: 8 })
    collection.window.frame(record)
    expect(collection.window.take()).toEqual([])
})

/** O que o painel mostra agora. */
const panel = () => renderToStaticMarkup(createElement(DiagnosticsCollection, { report: { dropped: 0, overhead: null, ground: null } as unknown as FramesReport, collection }))

it("um único POST sem resposta, com a mesa parada: tenta de novo o mesmo lote e termina com desfecho indisponível", async () => {
    await start()
    collection.window.frame(record)
    const signals: AbortSignal[] = []
    send.mockImplementation(async (_url, init) => {
        if (init?.method !== "POST") return answer()()
        signals.push(init.signal!)
        return new Promise<Response>(() => {})
    })
    await vi.advanceTimersByTimeAsync(60_000 + 19_000)
    expect(collection.snapshot()).toMatchObject({ phase: "on", failing: false })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(collection.snapshot()).toMatchObject({ waiting: true, failing: true, unknown: 0 })
    expect(panel()).toContain("A mesa tenta de novo sozinha.")
    await vi.advanceTimersByTimeAsync(2 * 60_000)
    const tries = posts()
    expect(tries).toHaveLength(3)
    for (const each of tries) expect(each).toEqual(tries[0])
    expect(signals.every(({ aborted }) => aborted)).toBe(true)
    expect(collection.snapshot()).toMatchObject({ phase: "on", waiting: false, lost: 0, unknown: amount(tries[0]) })
    expect(panel()).toContain("Envio ao Opex indisponível na última tentativa. O próximo sai quando houver novas medições.")
    expect(panel()).toContain("Desfecho indisponível")
    expect(panel()).not.toContain("tenta de novo")
    // A rede volta: parada, a mesa não pede nada; com uso, envia e a mensagem sai.
    send.mockImplementation(answer({ batch: "e1", accepted: 5 }))
    const calls = send.mock.calls.length
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(send).toHaveBeenCalledTimes(calls)
    collection.window.frame(record)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(posts()).toHaveLength(4)
    expect(panel()).toContain("Aguardando a confirmação do Opex.")
    expect(panel()).not.toContain("última tentativa")
})

it("uma pausa que a página não viu descarta o que ela mediu desde a última notícia", async () => {
    await start()
    collection.window.frame(record)
    send.mockImplementation(async (_url, init) => answer({ period: 9, result: init?.method === "POST" ? "refused" : null })())
    await vi.advanceTimersByTimeAsync(50_000)
    window.dispatchEvent(new Event("pagehide"))
    // Medido com o pedido no ar: ainda é do período que a página conhecia.
    collection.window.frame(record)
    await vi.advanceTimersByTimeAsync(0)
    const [first] = posts()
    expect(first.period).toBe(0)
    expect(collection.snapshot()).toMatchObject({ phase: "on", lost: 2 * amount(first), unknown: 0 })
    send.mockImplementation(answer({ period: 9 }))
    collection.window.frame(record)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(posts()).toHaveLength(2)
    expect(posts()[1]).toMatchObject({ period: 9 })
    // Nem a perda conta ao servidor o que houve na pausa.
    expect(posts()[1].series.some(({ metric }) => metric === "lost")).toBe(false)
    expect(amount(posts()[1])).toBe(amount(first))
})

it("a taxa da abertura deixou de valer: para de enviar, espera o que já saiu e pede para recarregar", async () => {
    await start()
    collection.window.frame(record)
    send.mockImplementation(answer({ batch: "e1", accepted: 5 }))
    await vi.advanceTimersByTimeAsync(60_000)
    send.mockImplementation(answer({ rates: [0.5] }))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(collection.snapshot()).toMatchObject({ phase: "resampled", waiting: true })
    collection.window.frame(record)
    send.mockImplementation(answer({ rates: [0.5], confirmed: ["e1"] }))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(collection.snapshot()).toMatchObject({ phase: "resampled", waiting: false, confirmedAt: expect.any(Number), lost: 0, unknown: 0 })
    const calls = send.mock.calls.length
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(send).toHaveBeenCalledTimes(calls)
    expect(posts()).toHaveLength(1)
})

it.each([["doNotTrack", "1"], ["globalPrivacyControl", true]] as const)("%s ligado durante a pausa encerra também a consulta", async (name, value) => {
    send.mockImplementation(answer({ enabled: false }))
    await start()
    signal(name, value)
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(send).toHaveBeenCalledTimes(1)
})
