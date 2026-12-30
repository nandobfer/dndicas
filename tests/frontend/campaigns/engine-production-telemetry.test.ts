/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { GET, POST } from "@/app/api/campaigns/[id]/table/diagnostics/route"
import { DiagnosticCollection } from "@/features/campaigns/engine/diagnostic-transport"
import type { FrameRecord } from "@/features/campaigns/engine/frame-profiler"
import { setDetail } from "@/features/telemetry/server/detail"
import { EpicDiagnostics } from "@/features/telemetry/server/epic-diagnostics"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { receive } from "../../fixtures/opex-production-telemetry/v1/receiver"
import type { ProductionBatch } from "../../fixtures/opex-production-telemetry/v1/receiver/production-contract"

const m = vi.hoisted(() => ({ person: "ana", desktop: false, emitter: null as unknown }))
vi.mock("@/features/desktop/runtime", async (original) => ({ ...(await original<object>()), isDesktop: () => m.desktop }))
vi.mock("@/features/auth/server/actor", async (original) => ({ ...(await original<object>()), requirePermissionActor: async () => ({ id: m.person }) }))
vi.mock("@/features/campaigns/server/access", async (original) => ({ ...(await original<object>()), requireCampaignMember: async () => ({ campaign: { status: "active", kind: "campaign" } }) }))
// O happy-dom não deixa o pedido levar Origin e Host. A regra é conferida em engine-diagnostics-route.test.ts.
vi.mock("@/features/external-apps/server/request-origin", () => ({ crossOriginRefusal: () => null }))
vi.mock("@/features/telemetry/server/epic-diagnostics", async (original) => ({ ...(await original<object>()), epicDiagnostics: () => m.emitter }))

/** Da mesa ao Opex, com a rota e o emissor de verdade. Só o Opex é de mentira. */
const OPEX = "https://opex.example/api/v1/production-telemetry/batches",
    CAMPAIGN = "campanha-secreta",
    received: ProductionBatch[] = [],
    refusals: string[] = []
let emitter: EpicDiagnostics,
    /** A rota atende, e a resposta não chega à página. */
    mute = false
const deploy = (publication = "implantacao") => (m.emitter = emitter = new EpicDiagnostics({ kind: "production", url: OPEX, token: "segredo", publication, commit: "c".repeat(40) }))
/** O processo novo, da mesma implantação, não lembra de nada. O anterior entrega o que tinha antes de sair. */
async function restart() {
    await emitter.close()
    delete (globalThis as { __engineDiagnostics?: unknown }).__engineDiagnostics
    deploy()
}
const frames = () => received.flatMap(({ measurements }) => measurements).reduce((sum, item) => sum + (item.metric === "draw" && item.kind === "distribution" ? item.count : 0), 0)
const network = async (url: string, init?: RequestInit) => {
    if (url === OPEX) {
        const answer = receive(String(init!.body), received)
        // Lote fora do contrato da OPE-294 derruba o teste, e não só o envio.
        if (!answer.ok) refusals.push(await answer.clone().text())
        return answer
    }
    const params = { params: Promise.resolve({ id: CAMPAIGN }) },
        headers = { "Content-Type": "application/json", Origin: "http://localhost", Host: "localhost" }
    const response = await (init?.method === "POST" ? POST(new NextRequest(`http://localhost${url}`, { method: "POST", headers, body: String(init.body) }), params) : GET(new NextRequest(`http://localhost${url}`, { headers }), params))
    if (mute) throw new Error("rede")
    return response
}
const record = (engine: "classic" | "rust"): FrameRecord => ({
    activity: "camera",
    complexity: "medium",
    quality: "high",
    scene: 1,
    waited: 1,
    draw: 8,
    spent: new Map([["light", 5], ["other", 3]]),
    bridge: new Map(),
    kinds: { light: engine, compose: engine },
    interval: 16,
    surfaces: [{ full: true, area: 100, reused: 0, regions: 1 }] as unknown as FrameRecord["surfaces"],
})
const table = (person: string) => {
    m.person = person
    const collection = new DiagnosticCollection()
    return { collection, stop: collection.start(CAMPAIGN, { enabled: true, sampleRate: 1, publication: "implantacao" }) }
}
async function pass(ms: number) {
    for (let at = 0; at < ms; at += 5_000) {
        await vi.advanceTimersByTimeAsync(5_000)
        emitter.tick()
        await vi.advanceTimersByTimeAsync(0)
    }
}
beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-29T18:04:00.000Z") })
    vi.stubGlobal("fetch", vi.fn(network))
    telemetry.configure({ enabled: true, sampleRate: 1 })
    setDetail(true)
    deploy()
    mute = false
    m.desktop = false
    received.length = 0
    refusals.length = 0
})
afterEach(() => {
    expect(refusals).toEqual([])
    vi.useRealTimers()
    vi.unstubAllGlobals()
    setDetail(false)
    telemetry.configure({ enabled: false, sampleRate: 1 })
})

it("com o painel fechado, um minuto de mesa chega ao Opex e volta como confirmado, sem dizer de quem", async () => {
    const { collection, stop } = table("ana")
    await vi.advanceTimersByTimeAsync(0)
    for (let i = 0; i < 30; i++) collection.window.frame(record("rust"))
    await pass(4 * 60_000)
    expect(collection.snapshot()).toMatchObject({ phase: "on", waiting: false, confirmedAt: expect.any(Number), lost: 0 })
    const work = received.flatMap(({ measurements }) => measurements).find(({ metric }) => metric === "work")
    expect(work).toMatchObject({ count: 30, dimensions: { engine: "rust", platform: "browser" } })
    const all = JSON.stringify(received)
    for (const secret of ["ana", CAMPAIGN, "segredo"]) expect(all).not.toContain(`"${secret}"`)
    expect(received[0].release).toEqual({ commit: "c".repeat(40) })
    stop()
})

it("cada janela sai pelo motor e pela plataforma dela, em séries que não se misturam", async () => {
    const run = async (desktop: boolean, engine: "classic" | "rust") => {
        m.desktop = desktop
        const { collection, stop } = table(`${engine}-${desktop}`)
        await vi.advanceTimersByTimeAsync(0)
        collection.window.frame(record(engine))
        stop()
        await vi.advanceTimersByTimeAsync(0)
    }
    await run(false, "classic")
    await run(false, "rust")
    await run(true, "rust")
    vi.stubGlobal("matchMedia", () => ({ matches: true }))
    await run(false, "rust")
    await pass(60_000)
    const work = received.flatMap(({ measurements }) => measurements).filter(({ metric }) => metric === "work")
    expect(work.map(({ dimensions: { engine, platform }, ...item }) => [engine, platform, item.kind === "distribution" && item.count]).sort()).toEqual([["classic", "browser", 1], ["rust", "browser", 1], ["rust", "desktop", 1], ["rust", "pwa", 1]])
})

it("a implantação trocou: a página aberta antes para de enviar e nada dela entra na nova", async () => {
    const { collection, stop } = table("ana")
    await vi.advanceTimersByTimeAsync(0)
    collection.window.frame(record("rust"))
    deploy("seguinte")
    await pass(5 * 60_000)
    expect(collection.snapshot()).toMatchObject({ phase: "stale", waiting: false })
    expect(collection.snapshot().lost).toBeGreaterThan(0)
    expect(received.length).toBeGreaterThan(0)
    for (const { measurements, collection } of received) expect({ measurements, collection }).toMatchObject({ measurements: [], collection: { received: 0, discarded: { expired: 0, invalid: 0 } } })
    stop()
})

it("o Opex grava, a resposta à página se perde e o servidor reinicia: o reenvio não soma de novo, e a mesa segue enviando", async () => {
    const { collection, stop } = table("ana")
    await vi.advanceTimersByTimeAsync(0)
    collection.window.frame(record("rust"))
    await vi.advanceTimersByTimeAsync(59_000)
    mute = true
    await vi.advanceTimersByTimeAsync(1_000)
    await restart()
    mute = false
    expect(frames()).toBe(1)
    await pass(2 * 60_000)
    expect(frames()).toBe(1)
    expect(collection.snapshot()).toMatchObject({ phase: "on", waiting: false, confirmedAt: null, lost: 0 })
    expect(collection.snapshot().unknown).toBeGreaterThan(0)
    collection.window.frame(record("rust"))
    await pass(4 * 60_000)
    expect(frames()).toBe(2)
    expect(collection.snapshot().confirmedAt).not.toBeNull()
    expect(JSON.stringify(received)).not.toContain("generation")
    stop()
})

it("o administrador desliga antes do envio e religa na mesma partida: a perda aparece uma vez, e só o que veio depois chega", async () => {
    const { collection, stop } = table("ana")
    await vi.advanceTimersByTimeAsync(0)
    collection.window.frame(record("rust"))
    setDetail(false)
    await pass(60_000)
    const { lost } = collection.snapshot()
    expect(lost).toBeGreaterThan(0)
    collection.window.frame(record("classic"))
    await pass(2 * 60_000)
    expect(collection.snapshot()).toMatchObject({ phase: "off", waiting: false, lost, unknown: 0 })
    setDetail(true)
    await pass(60_000)
    expect(collection.snapshot()).toMatchObject({ phase: "on", lost })
    expect(frames()).toBe(0)
    collection.window.frame(record("rust"))
    await pass(4 * 60_000)
    expect(frames()).toBe(1)
    expect(collection.snapshot()).toMatchObject({ waiting: false, confirmedAt: expect.any(Number), lost, unknown: 0 })
    stop()
})

it("desligado e religado entre dois envios, sem a página saber: nada do que foi medido na pausa chega ao Opex", async () => {
    const { collection, stop } = table("ana")
    await pass(10_000)
    collection.window.frame(record("rust"))
    const calls = vi.mocked(fetch).mock.calls.length
    setDetail(false)
    emitter.observe()
    collection.window.frame(record("rust"))
    await pass(20_000)
    collection.window.frame(record("rust"))
    setDetail(true)
    emitter.observe()
    collection.window.frame(record("rust"))
    await pass(20_000)
    // Nenhuma resposta chegou à página durante a pausa.
    expect(vi.mocked(fetch).mock.calls.length).toBe(calls)
    await pass(10_000)
    expect(collection.snapshot()).toMatchObject({ phase: "on", waiting: false, unknown: 0 })
    expect(collection.snapshot().lost).toBeGreaterThan(0)
    collection.window.frame(record("rust"))
    await pass(5 * 60_000)
    expect(frames()).toBe(1)
    expect(received.flatMap(({ measurements }) => measurements).some(({ metric }) => metric === "lost")).toBe(false)
    expect(collection.snapshot().confirmedAt).not.toBeNull()
    stop()
})

it("a taxa mudou e o servidor reiniciou: a mesa aberta com a antiga pede para recarregar em vez de perder tudo calada", async () => {
    const { collection, stop } = table("ana")
    await vi.advanceTimersByTimeAsync(0)
    collection.window.frame(record("rust"))
    await pass(60_000)
    telemetry.configure({ enabled: true, sampleRate: 0.5 })
    collection.window.frame(record("rust"))
    await pass(3 * 60_000)
    // Sem reinício, a taxa antiga ainda vale, e cada lote sai com a dele.
    expect(collection.snapshot()).toMatchObject({ phase: "on", lost: 0 })
    expect(frames()).toBe(2)
    await restart()
    collection.window.frame(record("rust"))
    await pass(60_000)
    expect(collection.snapshot()).toMatchObject({ phase: "resampled", waiting: false })
    const calls = received.length
    collection.window.frame(record("rust"))
    await pass(5 * 60_000)
    expect(frames()).toBe(2)
    expect(received.slice(calls).every(({ collection: { received } }) => received === 0)).toBe(true)
    stop()
})
