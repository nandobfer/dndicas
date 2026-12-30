/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { TableEngine } from "@/features/campaigns/engine/measurement"
import { classicCore } from "@/features/campaigns/engine/classic"
import { stage } from "@/features/campaigns/engine/frame-profiler"
import { everything } from "@/features/campaigns/maps/invalidation"
import { createRenderer, type Frame } from "@/features/campaigns/maps/renderer"
import { initialGrid } from "@/features/campaigns/maps/schema"
import type { EngineCore } from "@/features/vtt-engine/contracts"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { fakeExports } from "../../backend/vtt-engine/fake-wasm"
import { pixelCanvas } from "./pixel-canvas"

let clock = 0,
    /** O planejador do Rust recusa as contas. */
    broken = false,
    engine: TableEngine,
    leave: () => void
const view: Frame = {
    camera: { x: 0, y: 0, zoom: 1 },
    grid: { ...initialGrid, enabled: false },
    tool: "move",
    pointer: { x: 0, y: 0 },
    free: false,
    selected: false,
    view: { width: 24, height: 16 },
    map: { width: 24, height: 16 },
}
beforeEach(() => {
    localStorage.clear()
    vi.stubGlobal("devicePixelRatio", 1)
    clock = 1000
    vi.spyOn(performance, "now").mockImplementation(() => clock)
    broken = false
    const exports = fakeExports(),
        plan = exports.meridiano_compose_plan as (count: number) => number
    engine = new TableEngine(async (): Promise<EngineCore> => createWasmCore({ ...exports, meridiano_compose_plan: (count: number) => (broken ? 0 : plan(count)) } as never))
    leave = engine.enter()
})
afterEach(() => {
    leave()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})
/** Uma mesa em que cada camada gasta um tempo conhecido. */
function table(measured: boolean) {
    const front = pixelCanvas(),
        back = pixelCanvas(),
        order: string[] = [],
        renderer = createRenderer(front.canvas, { back: back.canvas, compose: measured ? engine.compose : undefined }),
        layer = (slot: Parameters<typeof renderer.register>[0], ms: number, color: string, x: number) =>
            renderer.register(
                slot,
                (ctx) => {
                    order.push(slot)
                    clock += ms
                    ctx.fillStyle = color
                    ctx.fillRect(x, 0, 6, 6)
                },
                () => {
                    clock += 0.5
                    return {}
                },
            )
    layer("terrain", 2, "terra", 0)
    layer("vision", 5, "luz", 3)
    layer("tokens", 3, "peça", 6)
    layer("tools", 1, "traço", 9)
    renderer.register("mask", (ctx) => {
        clock += 4
        stage("sight", () => void (clock += 6))
        ctx.fillStyle = "véu"
        ctx.fillRect(12, 0, 6, 6)
    })
    return { renderer, order, pixels: () => [back.pixels(), front.pixels()] }
}

it("cada camada paga pela própria etapa, na descrição e na pintura", () => {
    table(true).renderer.draw(view, everything(), clock - 7)
    const [{ costs, draws, waits }] = engine.samples.snapshot().groups
    expect(Object.fromEntries(costs.map(({ stage, stats }) => [stage, stats.total]))).toMatchObject({ map: 2.5, light: 5.5, tokens: 3.5, drawings: 1.5, fog: 4, sight: 6 })
    expect(costs.reduce((sum, { stats }) => sum + stats.total, 0)).toBeCloseTo(draws.total)
    expect(waits.median).toBe(7)
})
it("medir não muda pixels, ordem das camadas nem a quantidade de desenhos", () => {
    const plain = table(false),
        measured = table(true)
    plain.renderer.draw(view)
    measured.renderer.draw(view)
    expect(measured.pixels()).toEqual(plain.pixels())
    expect(measured.order).toEqual(plain.order)
})
it("o quadro desenhado vai para o envio com as mesmas etapas da leitura local, e Zerar não o tira de lá", () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ success: false }, { status: 503 })))
    const stop = engine.collection.start("c1", { enabled: true, sampleRate: 1, publication: "pub" })
    table(true).renderer.draw(view, everything(), clock - 7)
    const [{ costs }] = engine.samples.snapshot().groups
    engine.clear()
    const sent = engine.collection.window.take().flatMap(({ series }) => series).flatMap((each) => (each.metric === "duration" && each.kind === "distribution" ? [[each.operation.split(".").at(-1), each.sum]] : []))
    expect(Object.fromEntries(sent)).toEqual(Object.fromEntries(costs.map(({ stage, stats }) => [stage, stats.total])))
    stop()
})
it("falha da medição não para o desenho nem os outros sinais do quadro", () => {
    vi.spyOn(engine.samples, "frame").mockImplementation(() => {
        throw new Error("amostra")
    })
    const { renderer, pixels } = table(true),
        plain = table(false)
    renderer.draw(view)
    plain.renderer.draw(view)
    expect(pixels()).toEqual(plain.pixels())
    expect(engine.samples.snapshot()).toMatchObject({ groups: [], dropped: 1 })
    expect(engine.composeUsage.snapshot().classic.frames?.count).toBe(1)
})
it("erro de uma camada chega a quem desenha, e o quadro entra como perdido", () => {
    const { renderer } = table(true),
        failure = new Error("camada")
    const off = renderer.register("self", () => {
        throw failure
    })
    expect(() => renderer.draw(view)).toThrow(failure)
    expect(engine.samples.snapshot()).toMatchObject({ groups: [], dropped: 1 })
    off()
    renderer.draw(view)
    expect(engine.samples.snapshot().groups[0].frames).toBe(1)
})
it("quadro sem medidor aberto, como o da Preparação, não entra na amostra", () => {
    table(false).renderer.draw(view)
    expect(engine.samples.snapshot()).toMatchObject({ groups: [], dropped: 0 })
})
const still = () => ({ back: { full: false, boxes: [] }, front: { full: false, boxes: [] }, content: false }) as unknown as ReturnType<typeof everything>
const moved = (x: number): Frame => ({ ...view, camera: { ...view.camera, x } })
const composed = () => engine.samples.snapshot().groups.map(({ composers }) => Object.entries(composers).filter(([, stats]) => stats).map(([kind, stats]) => [kind, stats!.count]))

it("o motor do quadro é o que trabalhou: Rust escolhido e refeito inteiro não vira quadro planejado em Rust", async () => {
    await engine.runtime.request()
    const { renderer } = table(true)
    renderer.draw(view, everything())
    expect(composed()).toEqual([[["idle", 1]]])
    expect(engine.samples.snapshot().groups[0].costs.find(({ stage }) => stage === "plan")?.engine).toBe("none")
    engine.clear()
    renderer.draw(moved(1), still())
    expect(composed()).toEqual([[["rust", 1]]])
})
it("o Rust que falha no meio do quadro o deixa como recuperação, e o seguinte é do Clássico", async () => {
    await engine.runtime.request()
    const { renderer } = table(true)
    renderer.draw(view, everything())
    engine.clear()
    broken = true
    renderer.draw(moved(1), still())
    expect(composed()).toEqual([[["recovery", 1]]])
    engine.clear()
    renderer.draw(moved(2), still())
    expect(composed()).toEqual([[["classic", 1]]])
})
it("uma conferência cara pesa no quadro percebido, mas não na comparação entre os motores", async () => {
    await engine.runtime.request()
    const { renderer } = table(true),
        reference = classicCore.compose.plan
    renderer.draw(view, everything())
    engine.clear()
    vi.spyOn(classicCore.compose, "plan").mockImplementation((...args) => {
        // O binário de mentira usa a mesma conta: os dois lados custam 300 ms, e a conferência seguinte ainda não venceu.
        clock += 300
        return reference(...args)
    })
    renderer.draw(moved(1), still())
    const [{ draws, composers, costs }] = engine.samples.snapshot().groups
    expect(costs.find(({ stage }) => stage === "checks")?.stats.total).toBe(300)
    expect(draws.worst - composers.rust!.worst).toBe(300)
})
it("o vídeo que anda sozinho é medido à parte, com os mesmos pixels e sem cortar o gesto", () => {
    const { renderer, pixels } = table(true),
        plain = table(false)
    for (const each of [plain.renderer, renderer]) {
        each.draw(view)
        each.drawBack(view)
    }
    expect(pixels()).toEqual(plain.pixels())
    const { groups, ground } = engine.samples.snapshot()
    expect(groups.reduce((sum, { frames }) => sum + frames, 0)).toBe(1)
    // Terreno 2 ms; as camadas da frente não são pintadas.
    expect(ground!.draws.count).toBe(1)
    expect(ground!.costs.find(({ stage }) => stage === "map")?.stats.total).toBe(2)
    expect(ground!.costs.reduce((sum, { stats }) => sum + stats.total, 0)).toBeCloseTo(ground!.draws.total)
})
it("erro no fundo em vídeo chega intacto e conta como perda", () => {
    const { renderer } = table(true),
        failure = new Error("fundo")
    renderer.register("terrain", () => {
        throw failure
    })
    expect(() => renderer.drawBack(view)).toThrow(failure)
    expect(engine.samples.snapshot()).toMatchObject({ groups: [], ground: null, dropped: 1 })
    expect(stage("map", () => 1)).toBe(1)
})
it("fora do quadro, a conta que o Rust falhou vai para o envio como recuperação, e a seguinte como Clássico", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ success: false }, { status: 503 })))
    leave()
    engine = new TableEngine(async () => createWasmCore(fakeExports({ meridiano_grid_cell: () => 0 })))
    leave = engine.enter()
    await engine.runtime.request()
    const stop = engine.collection.start("c1", { enabled: true, sampleRate: 1, publication: "pub" }),
        cell = () => engine.runtime.use("grid", (core) => core.grid.cell(initialGrid, { x: 1, y: 1 }))
    cell()
    cell()
    const served = engine.collection.window.take().flatMap(({ series }) => series).flatMap((each) => (each.operation === "campaigns.table.engine.grid" && each.kind === "distribution" ? [[each.dimensions.engine, each.count]] : []))
    expect(served).toEqual([["recovery", 1], ["classic", 1]])
    stop()
})
