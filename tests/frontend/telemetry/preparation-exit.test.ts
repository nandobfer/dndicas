/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createTelemetryClient, type TelemetryClient } from "@nandobfer/integracoes/telemetria/browser"
import { INTERACT_EVERY, PreparationVisit } from "@/features/campaigns/preparation/telemetry"
import type { TelemetryOperation } from "@/features/telemetry/catalog"
import { TELEMETRY_CLIENT } from "@/features/telemetry/exit"

vi.mock("@/lib/observability/umami", () => ({ trackCampaignAction: vi.fn() }))

/** O cliente de verdade com transporte falso: o que importa aqui é o que sai da aba, e quando. */
const send = vi.fn((_url: string, _init: RequestInit) => Promise.resolve(Response.json({})))
const batches = () => send.mock.calls.map(([, { body, keepalive }]) => ({ keepalive, signals: (JSON.parse(body as string) as { signals: { operation: string; durationMs: number }[] }).signals.map(({ operation, durationMs }) => [operation, Math.floor(durationMs / 100) * 100]) }))
const INTERACTION = ["preparation.network.interact_small", 300]

let client: TelemetryClient<TelemetryOperation>
let detach: () => void
let leave: () => void
const settle = () => vi.advanceTimersByTimeAsync(0)
const hide = () => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(true)
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden")
    document.dispatchEvent(new Event("visibilitychange"))
}
const close = () => window.dispatchEvent(new Event("pagehide"))
async function gesture() {
    const event = new Event("click", { bubbles: true })
    Object.defineProperty(event, "timeStamp", { value: performance.now() - 300 })
    document.querySelector("button")!.dispatchEvent(event)
    vi.advanceTimersToNextFrame()
    await vi.advanceTimersByTimeAsync(1)
}
/** Na Rede, com um gesto no minuto aberto e a fila do cliente já entregue. */
async function interacted(enabled = true) {
    client = createTelemetryClient({ ...TELEMETRY_CLIENT, enabled, sampleRate: 1 })
    detach = client.attach()
    const visit = new PreparationVisit(client)
    document.body.innerHTML = '<section><div data-preparation-panel="network"><button></button></div></section>'
    visit.watch(document.querySelector("section")!)
    leave = visit.enter(false)
    visit.show({ area: "rede", view: "network", scene: null })
    visit.ready("network", 1)
    await client.flush()
    send.mockClear()
    await gesture()
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "requestAnimationFrame", "cancelAnimationFrame"] })
    vi.stubGlobal("fetch", send)
})
afterEach(async () => {
    close()
    leave()
    detach()
    await settle()
    send.mockReset().mockImplementation(() => Promise.resolve(Response.json({})))
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
})

it("fechar a aba com a fila vazia entrega o minuto aberto num envio que sobrevive à página, uma vez", async () => {
    await interacted()
    hide()
    expect(send).not.toHaveBeenCalled()
    close()
    // Já saiu, sem depender de temporizador nem de resposta.
    expect(batches()).toEqual([{ keepalive: true, signals: [INTERACTION] }])
    close()
    await vi.advanceTimersByTimeAsync(2 * INTERACT_EVERY)
    expect(send).toHaveBeenCalledTimes(1)
})

it("com outro lote ainda no ar, o minuto aberto sai mesmo assim, sem repetir nada", async () => {
    await interacted()
    client.record("preparation.scene.return", { outcome: "ok", durationMs: 200 })
    send.mockImplementation(() => new Promise(() => {}))
    hide()
    close()
    expect(batches()).toEqual([
        { keepalive: true, signals: [["preparation.scene.return", 200]] },
        { keepalive: true, signals: [INTERACTION] },
    ])
})

it("o minuto que acaba com a aba oculta não espera a volta dela", async () => {
    await interacted()
    hide()
    await vi.advanceTimersByTimeAsync(INTERACT_EVERY)
    expect(batches()).toEqual([{ keepalive: true, signals: [INTERACTION] }])
    close()
    expect(send).toHaveBeenCalledTimes(1)
})

it.each([
    ["429", () => Promise.resolve(new Response(null, { status: 429 }))],
    ["503", () => Promise.resolve(new Response(null, { status: 503 }))],
    ["falha de rede", () => Promise.reject(new TypeError("Failed to fetch"))],
])("o envio de saída é uma tentativa só: %s não o repete, mesmo com a aba viva", async (_name, answer) => {
    await interacted()
    send.mockImplementation(answer)
    hide()
    await vi.advanceTimersByTimeAsync(INTERACT_EVERY)
    expect(send).toHaveBeenCalledTimes(1)
    // Ainda está no ar: a tentativa única não é abortada.
    expect(send.mock.calls[0]![1].signal!.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(5 * INTERACT_EVERY)
    expect(send).toHaveBeenCalledTimes(1)
})

it("com a coleta desligada, fechar a aba não envia nada", async () => {
    await interacted(false)
    hide()
    close()
    expect(send).not.toHaveBeenCalled()
})
