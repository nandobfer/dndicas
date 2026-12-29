/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { planRegions } from "@/features/campaigns/maps/regions"
import { nativePlanSchema, type NativePlan } from "@/features/desktop/cache-contract"
import type { MapPlan, MapView } from "@/features/vtt-engine/contracts"

const view = (x = 0): MapView => ({ width: 8192, height: 6000, x, y: 0, zoom: 0.2, viewWidth: 800, viewHeight: 600, density: 1 })
let now: number, answers: ((answer: MapPlan | Error) => Promise<void>)[]
beforeEach(() => {
    vi.resetModules()
    now = 0
    answers = []
    vi.spyOn(performance, "now").mockImplementation(() => now)
})
afterEach(() => vi.restoreAllMocks())
async function setup() {
    const { NativePlans } = await import("@/features/desktop/native-engine")
    const { DesktopUsage } = await import("@/features/desktop/cache-telemetry")
    const usage = new DesktopUsage()
    const ask = vi.fn(
        () =>
            new Promise<NativePlan>((resolve, reject) => {
                answers.push(async (answer) => {
                    if (answer instanceof Error) reject(answer)
                    else resolve({ plan: answer, computeMs: 0.01 })
                    await new Promise<void>((next) => setTimeout(next))
                })
            }),
    )
    const plans = () => new NativePlans(ask, usage)
    /** Uma conta feita pelos dois, com o custo de cada um. */
    async function pair(native: number, wasm: number) {
        now += 5_000
        const own = plans()
        own.compare(view(), null, planRegions(view(), null), wasm)
        now += native
        await answers.pop()!(planRegions(view(), null))
        own.close()
    }
    return { usage, ask, plans, pair }
}

it("sem medições suficientes, a resposta pronta não é usada, só comparada", async () => {
    const { plans, usage } = await setup(),
        own = plans()
    own.ahead(view(), null)
    now += 2
    await answers.pop()!(planRegions(view(), null))
    expect(own.take(view(), null)).toBeUndefined()
    own.compare(view(), null, planRegions(view(), null), 0.1)
    expect(usage.snapshot().engine).toMatchObject({ native: { count: 1, total: 2 }, compute: { total: 0.01 }, wasm: { count: 1, total: 0.1 }, used: 0, late: 0 })
})
it("a comparação usa as mesmas contas nos dois motores", async () => {
    const { plans, pair, usage } = await setup()
    await pair(3, 1)
    const own = plans()
    own.ahead(view(), null)
    now += 500
    own.close()
    await answers.pop()!(planRegions(view(), null))
    await pair(5, 2)
    expect(usage.snapshot().engine).toMatchObject({ native: { count: 2, total: 8 }, compute: { count: 2 }, wasm: { count: 2, total: 3 }, answers: { count: 3, total: 508 } })
})
it("com a comunicação mais cara que a conta, continua no caminho síncrono", async () => {
    const { plans, pair, usage } = await setup()
    for (let i = 0; i < 10; i++) await pair(3, 0.1)
    expect(usage.worth(8192 * 6000)).toBe(false)
    const own = plans()
    own.ahead(view(), null)
    await answers.pop()!(planRegions(view(), null))
    expect(own.take(view(), null)).toBeUndefined()
})
it("quando compensa, a resposta serve só para a câmera e o nível que a pediram, uma vez", async () => {
    const { plans, pair, usage } = await setup()
    for (let i = 0; i < 8; i++) await pair(1, 4)
    const own = plans(),
        plan = planRegions(view(), null)
    own.ahead(view(), null)
    expect(own.take(view(), null)).toBeUndefined()
    await answers.pop()!(plan)
    expect(own.take(view(-10), null)).toBeUndefined()
    expect(own.take(view(), 2)).toBeUndefined()
    expect(own.take(view(), null)).toEqual(plan)
    expect(own.take(view(), null)).toBeUndefined()
    expect(usage.snapshot().engine.used).toBe(1)
    // A vantagem medida num mapa grande não vale para um pequeno.
    expect(usage.worth(1_000_000)).toBe(false)
})
it("resposta de abertura encerrada é descartada", async () => {
    const { plans, usage } = await setup(),
        own = plans()
    own.ahead(view(), null)
    own.close()
    await answers.pop()!(planRegions(view(), null))
    // Sem par, o tempo dela não entra na comparação.
    expect(usage.snapshot().engine).toMatchObject({ late: 1, used: 0, answers: { count: 1 }, native: null, compute: null, wasm: null })
})
it.each([
    ["falha", () => new Error("ipc"), "failure", { failed: 1 }],
    ["divergência", () => ({ ...planRegions(view(), null), level: 0 }), "divergence", { different: 1 }],
] as const)("%s desliga o nativo", async (_, answer, stopped, counted) => {
    const { plans, usage, ask } = await setup(),
        own = plans()
    own.compare(view(), null, planRegions(view(), null), 0.1)
    // A primeira comparação espera o intervalo desde o início da abertura.
    await answers.pop()!(answer())
    expect(usage.snapshot().engine).toMatchObject({ stopped, ...counted })
    plans().ahead(view(), null)
    expect(ask).toHaveBeenCalledOnce()
})
it("as comparações são espaçadas, limitadas e param com a página oculta", async () => {
    const { plans, pair, ask } = await setup(),
        own = plans()
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true)
    own.ahead(view(), null)
    expect(ask).not.toHaveBeenCalled()
    hidden.mockReturnValue(false)
    own.compare(view(), null, planRegions(view(), null), 0.1)
    await answers.pop()!(planRegions(view(), null))
    own.compare(view(-1), null, planRegions(view(-1), null), 0.1)
    expect(ask).toHaveBeenCalledTimes(1)
    for (let i = 1; i < 40; i++) await pair(3, 0.1)
    now += 5_000
    plans().compare(view(), null, planRegions(view(), null), 0.1)
    expect(ask).toHaveBeenCalledTimes(40)
})
it("recusa resposta fora do contrato", () => {
    const good = { level: 1, visible: 1, regions: [[0, 0, 0, 0, 512, 512]], computeUs: 12 }
    expect(nativePlanSchema.parse(good)).toEqual({ plan: { level: 1, visible: 1, regions: [{ col: 0, row: 0, x: 0, y: 0, width: 512, height: 512 }] }, computeMs: 0.012 })
    for (const bad of [{ ...good, visible: 2 }, { ...good, level: -1 }, { ...good, regions: [[0, 0]] }, { ...good, computeUs: null }]) expect(nativePlanSchema.safeParse(bad).success).toBe(false)
})
it("diz à mesa aberta o que foi feito de cada plano, com o cálculo e a ida e volta", async () => {
    const { plans, pair } = await setup(),
        { observeBridge } = await import("@/features/vtt-engine/bridge"),
        native = vi.fn(),
        off = observeBridge({ crossed: vi.fn(), native })
    await pair(3, 1)
    const own = plans()
    now += 5_000
    own.ahead(view(), null)
    now += 4
    own.close()
    await answers.pop()!(planRegions(view(), null))
    now += 5_000
    const failed = plans()
    failed.ahead(view(), null)
    await answers.pop()!(new Error("aplicativo"))
    expect(native.mock.calls.map(([cost]) => cost)).toEqual([{ outcome: "compared", compute: 0.01, total: 3 }, { outcome: "late", compute: 0.01, total: 4 }, { outcome: "failed" }])
    off()
    failed.close()
})
