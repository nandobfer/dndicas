import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { GET, POST } from "@/app/api/campaigns/[id]/table/diagnostics/route"
import { FRAME, limits, MEMORY } from "@/features/campaigns/engine/diagnostic-catalog"
import { observed, SeriesSet } from "@/features/telemetry/series"
import { APP_VERSION } from "@/lib/config/version"
import { DomainError } from "@/lib/api/route"

const m = vi.hoisted(() => ({ person: "", permission: vi.fn(), member: vi.fn(), emitter: null as null | { enabled: boolean; accept: ReturnType<typeof vi.fn>; refuse: ReturnType<typeof vi.fn>; status: () => object } }))
vi.mock("@/features/auth/server/actor", async (original) => ({ ...(await original<object>()), requirePermissionActor: m.permission }))
vi.mock("@/features/campaigns/server/access", async (original) => ({ ...(await original<object>()), requireCampaignMember: m.member }))
vi.mock("@/features/telemetry/server/epic-diagnostics", () => ({ epicDiagnostics: () => m.emitter }))

const by = { gesture: "camera", complexity: "medium", quality: "high", platform: "browser" }
const draw = observed({ operation: FRAME, metric: "draw", dimensions: by }, 8, limits.ms)
const lot = (over: object = {}) => ({ version: 1, id: crypto.randomUUID(), publication: "pub", generation, period: PERIOD, release: APP_VERSION, sampling: 0.5, window: { from: Date.now() - 1, to: Date.now() - 1 }, series: [draw], ...over })
let generation = "",
    period: number | null
const PERIOD = Date.now() - 3_600_000
/** O processo recomeça: a mesma implantação, sem lembrar de nada. */
const restart = () => delete (globalThis as { __engineDiagnostics?: unknown }).__engineDiagnostics
const params = { params: Promise.resolve({ id: "c1" }) }
const post = (body: unknown, headers: Record<string, string> = {}) =>
    POST(new NextRequest("http://localhost/api/campaigns/c1/table/diagnostics", { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost", Host: "localhost", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }), params)
const get = () => GET(new NextRequest("http://localhost/api/campaigns/c1/table/diagnostics"), params)

beforeEach(async () => {
    period = PERIOD
    restart()
    m.person = crypto.randomUUID()
    m.permission.mockReset().mockImplementation(async () => ({ id: m.person }))
    m.member.mockReset().mockResolvedValue({ campaign: { status: "active", kind: "campaign" } })
    m.emitter = { enabled: true, accept: vi.fn(() => ({ batch: "envio-1", accepted: 1, discarded: 2 })), refuse: vi.fn(), status: () => ({ enabled: true, period: m.emitter!.enabled ? period : null, rates: [0.5], publication: "pub", available: true, confirmed: ["envio-0", "envio-1"], lost: ["envio-9"] }) }
    generation = (await (await get()).json()).data.generation
    m.person = crypto.randomUUID()
})
afterEach(() => void vi.useRealTimers())

it("aceita o lote de quem joga a campanha e soma o reenvio uma vez só", async () => {
    const own = lot(),
        first = await post(own)
    expect(first.status).toBe(200)
    expect((await first.json()).data).toMatchObject({ enabled: true, publication: "pub", generation, result: "received", now: expect.any(Number), batch: "envio-1", accepted: 1, discarded: 2, confirmed: ["envio-1"], lost: [] })
    expect((await (await post(own)).json()).data).toMatchObject({ batch: "envio-1", accepted: 1, discarded: 2 })
    expect(m.emitter!.accept).toHaveBeenCalledTimes(1)
    expect(m.emitter!.accept).toHaveBeenCalledWith([draw], own.window, 0.5)
    expect(m.permission).toHaveBeenCalledWith("campaigns.play")
})

it("recusa quem não joga, a aventura, outra origem, outra versão e o excesso", async () => {
    expect((await post(lot(), { Origin: "https://outro.example" })).status).toBe(403)
    expect((await post(lot(), { "Content-Type": "text/plain" })).status).toBe(415)
    expect((await post(lot({ publication: "antiga" }))).status).toBe(409)
    expect((await post(lot({ release: "v0.0.1" }))).status).toBe(409)
    m.member.mockResolvedValueOnce({ campaign: { status: "active", kind: "adventure" } })
    expect((await post(lot())).status).toBe(409)
    m.member.mockRejectedValueOnce(new DomainError(404, "Campanha não encontrada."))
    expect((await post(lot())).status).toBe(404)
    m.permission.mockRejectedValueOnce(new DomainError(403, "Sem acesso."))
    expect((await post(lot())).status).toBe(403)
    expect(m.emitter!.accept).not.toHaveBeenCalled()
    for (let i = 0; i < 30; i++) await post(lot())
    expect((await post(lot())).status).toBe(429)
})

it("recusa o que não está no catálogo, os totais que não fecham e o lote grande", async () => {
    const wrong = [
        { ...draw, campaignId: "c1" },
        { ...draw, dimensions: { ...by, scene: "Cripta do Rei" } },
        { ...draw, dimensions: { ...by, gesture: "Cripta do Rei" } },
        { ...draw, dimensions: { gesture: "camera" } },
        { ...draw, metric: "constructor" },
        { ...draw, operation: "outra" },
        { ...draw, count: 2 },
        { ...draw, max: 1 },
        { ...draw, sum: 900 },
        { ...draw, buckets: [1] },
        // A faixa não é a do valor.
        { ...draw, buckets: draw.buckets.map((_, i) => Number(i === 0)) },
        { operation: FRAME, metric: "reused_area", dimensions: by, kind: "ratio", numerator: 2, denominator: 1 },
    ]
    for (const each of wrong) expect((await post(lot({ series: [each] }))).status).toBe(400)
    expect((await post("{")).status).toBe(400)
    expect(m.emitter!.refuse).toHaveBeenCalledTimes(wrong.length + 1)
    expect((await post("x".repeat(17 * 1024))).status).toBe(413)
    expect(m.emitter!.accept).not.toHaveBeenCalled()
})

it("sem ambiente de teste, desligada ou com o pedido de não ser medido, nada é somado", async () => {
    expect((await (await post(lot(), { DNT: "1" })).json()).data.enabled).toBe(false)
    expect((await (await post(lot(), { "Sec-GPC": "1" })).json()).data.enabled).toBe(false)
    expect((await (await get()).json()).data).toMatchObject({ enabled: true, result: null, batch: null })
    m.emitter!.enabled = false
    await post(lot())
    expect(m.emitter!.accept).not.toHaveBeenCalled()
    m.emitter = null
    expect((await (await post(lot())).json()).data.enabled).toBe(false)
    expect((await (await get()).json()).data).toMatchObject({ enabled: false, publication: null })
})

it("recusa intervalo invertido, longo, no futuro ou que atravessa a hora", async () => {
    const hour = Math.floor(Date.now() / 3_600_000) * 3_600_000
    for (const window of [undefined, { from: 2, to: 1 }, { from: hour - 1, to: hour }, { from: hour - 2_000_000, to: hour - 1_000_000 }, { from: hour + 7_200_000, to: hour + 7_200_000 }])
        expect((await post(lot({ window }))).status).toBe(400)
    expect(m.emitter!.accept).not.toHaveBeenCalled()
})

it("sem Content-Length, para de ler no trecho que passa do limite", async () => {
    let read = 0
    const cancel = vi.fn(),
        body = new ReadableStream<Uint8Array>(
            {
                pull(controller) {
                    read++
                    controller.enqueue(new Uint8Array(4 * 1024).fill(120))
                    if (read === 100) controller.close()
                },
                cancel,
            },
            { highWaterMark: 0 },
        ),
        request = new NextRequest("http://localhost/api/campaigns/c1/table/diagnostics", { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost", Host: "localhost" }, body, duplex: "half" } as ConstructorParameters<typeof NextRequest>[1])
    expect(request.headers.has("content-length")).toBe(false)
    expect((await POST(request, params)).status).toBe(413)
    expect(read).toBeLessThan(10)
    expect(cancel).toHaveBeenCalled()
})

it("cada pessoa só recebe o desfecho dos envios que levam medições dela", async () => {
    const own = m.person
    await post(lot())
    m.person = crypto.randomUUID()
    expect((await (await get()).json()).data).toMatchObject({ enabled: true, confirmed: [], lost: [] })
    m.person = own
    expect((await (await get()).json()).data).toMatchObject({ confirmed: ["envio-1"], lost: [] })
})

it("o mesmo identificador com outro conteúdo é conflito e não soma", async () => {
    const own = lot()
    await post(own)
    const again = await post({ ...own, series: [{ ...draw, dimensions: { ...by, gesture: "zoom" } }] })
    expect(again.status).toBe(409)
    expect((await again.json()).code).toBe("DIAGNOSTICS_CONFLICT")
    expect(m.emitter!.accept).toHaveBeenCalledTimes(1)
})

it("página de outra implantação é recusada sem mexer nos totais desta, mesmo com o formato de outra versão", async () => {
    for (const old of [lot({ publication: "antiga" }), lot({ release: "v0.0.1" }), { version: 0, publication: "antiga" }, { version: 0, publication: "pub", release: "v0.0.1" }]) {
        const response = await post(old)
        expect(response.status).toBe(409)
        expect((await response.json()).code).toBe("DIAGNOSTICS_STALE")
    }
    expect(m.emitter!.refuse).not.toHaveBeenCalled()
    expect(m.emitter!.accept).not.toHaveBeenCalled()
})

it("depois de reiniciar, o reenvio de um lote que pode já ter entrado não soma e tem desfecho desconhecido", async () => {
    const own = lot()
    await post(own)
    restart()
    expect((await (await post(own)).json()).data).toMatchObject({ result: "unknown", batch: null, accepted: 0, discarded: 0 })
    expect(m.emitter!.accept).toHaveBeenCalledTimes(1)
    const next = (await (await get()).json()).data.generation
    expect(next).not.toBe(generation)
    expect((await (await post(lot({ generation: next }))).json()).data.result).toBe("received")
    expect(m.emitter!.accept).toHaveBeenCalledTimes(2)
})

it("desligada, recusa o lote novo, mesmo reenviado depois de religar, e devolve o recibo do que já tinha entrado", async () => {
    const before = lot(),
        after = lot()
    await post(before)
    m.emitter!.enabled = false
    expect((await (await post(after)).json()).data).toMatchObject({ result: "refused", batch: null, accepted: 0, discarded: 0 })
    expect((await (await post(before)).json()).data).toMatchObject({ result: "received", batch: "envio-1", accepted: 1, discarded: 2 })
    expect((await post("{")).status).toBe(400)
    m.emitter!.enabled = true
    expect((await (await post(after)).json()).data.result).toBe("refused")
    expect(m.emitter!.accept).toHaveBeenCalledTimes(1)
    expect(m.emitter!.refuse).not.toHaveBeenCalled()
})

it("o que foi medido em outro período de coleta, ou começou antes deste, não entra", async () => {
    const accepted = lot()
    await post(accepted)
    period = Date.now() - 1_000
    const result = async (over: object) => (await (await post(lot(over))).json()).data.result
    expect(await result({})).toBe("refused")
    expect(await result({ period, window: { from: period - 1, to: period + 1 } })).toBe("refused")
    expect(m.emitter!.accept).toHaveBeenCalledTimes(1)
    expect(await result({ period, window: { from: period, to: period + 1 } })).toBe("received")
    // O que já tinha entrado antes da pausa mantém o recibo.
    expect((await (await post(accepted)).json()).data).toMatchObject({ result: "received", batch: "envio-1" })
    expect(m.emitter!.accept).toHaveBeenCalledTimes(2)
})

it("com a memória cheia, recusa lotes novos em vez de esquecer os que ainda podem voltar", async () => {
    vi.useFakeTimers({ now: Date.now(), toFake: ["Date"] })
    const own = lot()
    await post(own)
    const { known } = (globalThis as unknown as { __engineDiagnostics: { known: Map<string, unknown> } }).__engineDiagnostics,
        [sample] = known.values()
    while (known.size < 5_000) known.set(crypto.randomUUID(), sample)
    await get()
    const full = await post(lot())
    expect(full.status).toBe(429)
    expect((await full.json()).code).toBe("DIAGNOSTICS_FULL")
    expect((await (await post(own)).json()).data).toMatchObject({ result: "received", batch: "envio-1" })
    expect(m.emitter!.accept).toHaveBeenCalledTimes(1)
    vi.setSystemTime(Date.now() + 25 * 60_000)
    expect((await (await post(lot())).json()).data.result).toBe("received")
    expect(known.size).toBe(1)
})

it("só aceita a distribuição que alguma amostra poderia dar", async () => {
    const of = (values: number[], over: object = {}, unit: "ms" | "bytes" = "ms") => {
        const set = new SeriesSet(),
            named = unit === "ms" ? { operation: FRAME, metric: "draw", dimensions: by } : { operation: MEMORY, metric: "wasm", dimensions: { platform: "browser" } }
        for (const value of values) set.add(observed(named, value, limits[unit]))
        return { ...set.take()[0], ...over }
    }
    const status = async (series: object) => {
        m.person = crypto.randomUUID()
        return (await post(lot({ series: [series] }))).status
    }
    const MIB = 1024 * 1024
    for (const good of [of([1, 4]), of([5]), of([5, 5, 5]), of([4.5, 5.5]), of([1200, 5000, 3000]), of([0, 0.1, 0.2, 3, 16.67, 16.68, 40]), of(Array.from({ length: 5_000 }, (_, i) => i * 0.1)), of([3 * MIB, 9 * MIB, 5000 * MIB], {}, "bytes")]) expect(await status(good), JSON.stringify(good)).toBe(200)
    for (const bad of [
        of([1, 4], { sum: 7 }),
        of([1, 4], { sum: 2 }),
        of([5], { min: 4.5 }),
        of([5, 5], { sum: 10.1 }),
        // Os extremos estão na mesma faixa, e a terceira observação fica entre eles.
        of([4.5, 5, 5.5], { sum: 15.6 }),
        // A do meio não passa de 2.
        of([0.1, 1.5, 100], { sum: 103 }),
        of([1200, 3000, 5000], { sum: 12_000 }),
        of([3 * MIB, 5000 * MIB], { sum: 6000 * MIB }, "bytes"),
    ])
        expect(await status(bad), JSON.stringify(bad)).toBe(400)
})

it("o navegador não declara projeto, commit nem taxa inválida", async () => {
    for (const extra of [{ commit: "a".repeat(40) }, { project: "dndicas" }, { sampling: 0 }, { sampling: 2 }, { sampling: undefined }]) expect((await post(lot(extra))).status).toBe(400)
    expect(m.emitter!.accept).not.toHaveBeenCalled()
})

it("as consultas também têm limite, separado do dos envios", async () => {
    for (let i = 0; i < 30; i++) expect((await get()).status).toBe(200)
    expect((await get()).status).toBe(429)
    expect((await post(lot())).status).toBe(200)
})
