/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { planRegions } from "@/features/campaigns/maps/regions"
import type { MapOrigin } from "@/features/campaigns/engine/map-telemetry"
import type { ProgressiveSource } from "@/features/campaigns/maps/map-source"
import { initialGrid } from "@/features/campaigns/maps/schema"
import type { MapView } from "@/features/vtt-engine/contracts"
import { info, installDesktop, removeDesktop, report } from "./fake-desktop"

let clock: number, plans: { view: MapView; answer: (value: unknown) => void }[], reports: ((value: unknown) => void)[]
beforeEach(() => {
    vi.resetModules()
    localStorage.clear()
    clock = 10_000
    plans = []
    reports = []
    vi.spyOn(performance, "now").mockImplementation(() => clock)
    vi.spyOn(HTMLImageElement.prototype, "decode").mockResolvedValue()
})
afterEach(() => {
    removeDesktop()
    vi.restoreAllMocks()
})
const settle = () => new Promise<void>((next) => setTimeout(next))
async function mesa() {
    installDesktop({
        desktop_info: () => ({ ...info, capabilities: [...info.capabilities, "desktop.nativeEngine"] }),
        desktop_diagnostics: () => new Promise((resolve) => reports.push(resolve)),
        desktop_engine_plan: (args) => new Promise((resolve) => plans.push({ view: args.view as MapView, answer: resolve })),
    })
    const { connectDesktop } = await import("@/features/desktop/runtime"),
        { TableEngine } = await import("@/features/campaigns/engine/measurement")
    await connectDesktop()
    const engine = new TableEngine(() => new Promise(() => {})),
        leave = engine.enter()
    return { engine, leave }
}
const size = { width: 8192, height: 6000 }
async function plan(engine: Awaited<ReturnType<typeof mesa>>["engine"], origin: MapOrigin) {
    let source: ProgressiveSource | undefined
    const map = engine.maps.open({ ...size, image: `/${origin}`, video: false }, origin, (_, from) => void (source = from as ProgressiveSource), vi.fn())
    await settle()
    source!.paint({ drawImage: vi.fn() } as never, { camera: { x: 0, y: 0, zoom: 0.2 }, grid: initialGrid, view: { width: 800, height: 600 }, map: size } as never)
    // O pedido passa pela ponte do aplicativo, que é carregada sob demanda.
    await vi.waitFor(() => expect(plans).toHaveLength(1))
    return map
}
const answered = async () => {
    const { answer } = plans.pop()!,
        { level, visible, regions } = planRegions({ ...size, x: 0, y: 0, zoom: 0.2, viewWidth: 800, viewHeight: 600, density: devicePixelRatio || 1 }, null)
    answer({ level, visible, regions: regions.map(({ col, row, x, y, width, height }) => [col, row, x, y, width, height]), computeUs: 10 })
    await settle()
}
const told = (engine: Awaited<ReturnType<typeof mesa>>["engine"]) => Object.values(engine.samples.snapshot().native.outcomes).reduce((sum, count) => sum + count, 0)

it("plano pendente da Preparação não entra na amostra da mesa, e o do mapa publicado entra", async () => {
    const { engine, leave } = await mesa(),
        preparation = await plan(engine, "preparation")
    preparation.destroy()
    clock += 900
    await answered()
    expect(told(engine)).toBe(0)
    expect(engine.samples.snapshot().outside).toEqual([])
    clock += 5000
    const table = await plan(engine, "table")
    await answered()
    expect(told(engine)).toBe(1)
    table.destroy()
    leave()
})
it("resposta de um plano pedido antes de zerar não entra na amostra nova", async () => {
    const { engine, leave } = await mesa(),
        table = await plan(engine, "table")
    engine.clear()
    clock += 900
    await answered()
    expect(told(engine)).toBe(0)
    table.destroy()
    leave()
})
it("leitura do aplicativo começada antes de zerar não vira o primeiro pico da amostra nova", async () => {
    const { engine, leave } = await mesa(),
        used = (current: number) => ({ ...report, mainMemory: { current, peak: current } })
    engine.memory.sample()
    await vi.waitFor(() => expect(reports).toHaveLength(1))
    clock += 100
    engine.clear()
    clock += 100
    engine.memory.sample()
    await vi.waitFor(() => expect(reports).toHaveLength(2))
    reports[0](used(900))
    await settle()
    expect(engine.memory.snapshot().sources.app).toBeNull()
    reports[1](used(50))
    await vi.waitFor(() => expect(engine.memory.snapshot().sources.app).toEqual({ current: 50, peak: 50 }))
    leave()
})
