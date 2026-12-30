import { beforeEach, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { GET, POST } from "@/app/api/campaigns/[id]/table/diagnostics/route"
import { FRAME, limits } from "@/features/campaigns/engine/diagnostic-catalog"
import { observed } from "@/features/telemetry/series"
import { APP_VERSION } from "@/lib/config/version"
import { DomainError } from "@/lib/api/route"

const m = vi.hoisted(() => ({ person: "", permission: vi.fn(), member: vi.fn(), emitter: null as null | { enabled: boolean; accept: ReturnType<typeof vi.fn>; refuse: ReturnType<typeof vi.fn>; outdated: ReturnType<typeof vi.fn>; status: () => object } }))
vi.mock("@/features/auth/server/actor", async (original) => ({ ...(await original<object>()), requirePermissionActor: m.permission }))
vi.mock("@/features/campaigns/server/access", async (original) => ({ ...(await original<object>()), requireCampaignMember: m.member }))
vi.mock("@/features/telemetry/server/epic-diagnostics", () => ({ epicDiagnostics: () => m.emitter }))

const by = { gesture: "camera", complexity: "medium", quality: "high", platform: "browser" }
const draw = observed({ operation: FRAME, metric: "draw", dimensions: by }, 8, limits.ms)
const lot = (over: object = {}) => ({ version: 1, id: crypto.randomUUID(), publication: "pub", release: APP_VERSION, sampling: 0.5, window: { from: Date.now() - 1, to: Date.now() - 1 }, series: [draw], ...over })
const params = { params: Promise.resolve({ id: "c1" }) }
const post = (body: unknown, headers: Record<string, string> = {}) =>
    POST(new NextRequest("http://localhost/api/campaigns/c1/table/diagnostics", { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost", Host: "localhost", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }), params)
const get = () => GET(new NextRequest("http://localhost/api/campaigns/c1/table/diagnostics"), params)

beforeEach(() => {
    m.person = crypto.randomUUID()
    m.permission.mockReset().mockImplementation(async () => ({ id: m.person }))
    m.member.mockReset().mockResolvedValue({ campaign: { status: "active", kind: "campaign" } })
    m.emitter = { enabled: true, accept: vi.fn(() => ({ batch: "envio-1", accepted: 1, discarded: 2 })), refuse: vi.fn(), outdated: vi.fn(), status: () => ({ enabled: true, publication: "pub", available: true, confirmed: ["envio-0", "envio-1"], lost: ["envio-9"] }) }
})

it("aceita o lote de quem joga a campanha e soma o reenvio uma vez só", async () => {
    const own = lot(),
        first = await post(own)
    expect(first.status).toBe(200)
    expect((await first.json()).data).toMatchObject({ enabled: true, publication: "pub", now: expect.any(Number), batch: "envio-1", accepted: 1, discarded: 2, confirmed: ["envio-1"], lost: [] })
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
    expect((await (await get()).json()).data).toMatchObject({ enabled: true, batch: null })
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

it("página de outra implantação conta como vencida, mesmo com o formato de outra versão", async () => {
    const old = await post(lot({ publication: "antiga" }))
    expect((await old.json()).code).toBe("DIAGNOSTICS_STALE")
    expect(m.emitter!.outdated).toHaveBeenCalledWith(1)
    expect((await post({ version: 0, publication: "antiga" })).status).toBe(409)
    expect(m.emitter!.refuse).not.toHaveBeenCalled()
    expect(m.emitter!.accept).not.toHaveBeenCalled()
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
