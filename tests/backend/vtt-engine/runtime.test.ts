import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { classicCore } from "@/features/campaigns/engine/classic"
import { EngineFailure, type Capability, type EngineCore, type Preference } from "@/features/vtt-engine/contracts"
import { EngineRuntime } from "@/features/vtt-engine/runtime"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { LOAD_TIMEOUT, loadWasmCore } from "@/features/vtt-engine/wasm-loader"
import { fakeExports } from "./fake-wasm"
import { vectors } from "./vectors"

const grid = { x: 0, y: 0, size: 70, rotation: 0 }
const cell = (core: EngineCore) => core.grid.cell(grid, { x: 71, y: 1 })
const reasonOf = (run: () => unknown) => {
    try {
        run()
    } catch (error) {
        return (error as EngineFailure).reason
    }
}

describe("adaptador do binário", () => {
    it("devolve os resultados dos vetores e a versão do núcleo", () => {
        const core = createWasmCore(fakeExports())
        expect([core.kind, core.version, core.memory()]).toEqual(["rust", "1.2.3", 131072])
        for (const { grid, points, paths } of vectors.cases) {
            for (const p of points) expect(core.grid.toGrid(grid, p.world).x).toBeCloseTo(p.grid.x, 4)
            for (const p of paths) expect(core.measurement.path(grid, p.points).segments).toHaveLength(p.segments.length)
        }
    })
    it("só reconfigura a grade quando ela muda; o zoom não conta", () => {
        const base = fakeExports() as unknown as Record<string, (...n: number[]) => number>,
            set = vi.fn(base.meridiano_grid_set),
            core = createWasmCore({ ...base, meridiano_grid_set: set } as unknown as WebAssembly.Exports)
        set.mockClear()
        for (const zoom of [1, 2, 3]) core.grid.snap({ ...grid }, { x: 5, y: 5 }, "edges", zoom)
        expect(set).toHaveBeenCalledTimes(1)
        core.grid.snap({ ...grid, rotation: 5 }, { x: 5, y: 5 }, "edges", 1)
        expect(set).toHaveBeenCalledTimes(2)
    })
    it("duas trajetórias alternadas não se misturam", () => {
        const { measurement } = createWasmCore(fakeExports()),
            scale = { ...grid, enabled: true, distance: 1, diagonal: "simple" as const }
        const a = measurement.trail(scale),
            b = measurement.trail(scale)
        a.push({ x: 0, y: 0 })
        b.push({ x: 0, y: 0 })
        b.push({ x: 0, y: 700 })
        expect(a.reach({ x: 70, y: 0 }).total).toBeCloseTo(1)
        expect(b.reach({ x: 70, y: 700 }).total).toBeCloseTo(11)
    })
    it("recusa binário incompleto, de outra versão ou que devolve lixo", () => {
        expect(reasonOf(() => createWasmCore({}))).toBe("artifact")
        expect(reasonOf(() => createWasmCore(fakeExports({ meridiano_abi: () => 2 })))).toBe("version")
        const core = createWasmCore(fakeExports({ meridiano_grid_cell: () => 0, meridiano_grid_to_world: () => { throw new Error("trap") } }))
        expect(reasonOf(() => core.grid.cell(grid, { x: 1, y: 1 }))).toBe("result")
        expect(reasonOf(() => core.grid.toWorld(grid, { x: 1, y: 1 }))).toBe("execution")
    })
    it("uma capacidade ausente ou errada não derruba a outra", () => {
        const missing = createWasmCore(fakeExports({ meridiano_trail_reach: undefined }))
        expect([missing.problem("grid"), missing.problem("measurement")]).toEqual([null, "capability"])
        const other = createWasmCore(fakeExports({ meridiano_capability: (code: number) => (code ? 1 : 9) }))
        expect([other.problem("grid"), other.problem("measurement")]).toEqual(["capability", null])
        const wrong = createWasmCore(fakeExports({ meridiano_measure_path: () => 1 }))
        expect([wrong.problem("grid"), wrong.problem("measurement")]).toEqual([null, "artifact"])
    })
})

describe("carregamento", () => {
    const manifest = { abi: 1, file: "meridiano.0123456789abcdef.wasm" }
    const reply = (body: unknown, status = 200) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status })
    const answer = (...replies: (Response | Error)[]) => {
        const fetch = vi.fn(async (_url: string, _init?: RequestInit) => {
            const next = replies.shift()!
            if (next instanceof Error) throw next
            return next
        })
        vi.stubGlobal("fetch", fetch)
        return fetch
    }
    afterEach(() => {
        vi.useRealTimers()
        vi.unstubAllGlobals()
        vi.restoreAllMocks()
    })
    const reason = () => loadWasmCore().then(() => "ok", (error: EngineFailure) => error.reason)

    it("lê o manifesto sem cache e liga o binário indicado", async () => {
        const fetch = answer(reply(manifest), reply("x"))
        vi.spyOn(WebAssembly, "instantiate").mockResolvedValue({ instance: { exports: fakeExports() } } as never)
        expect((await loadWasmCore()).version).toBe("1.2.3")
        expect(fetch.mock.calls.map(([url, init]) => [url, init?.cache])).toEqual([["/engine/manifest.json", "no-cache"], [`/engine/${manifest.file}`, undefined]])
    })
    it("com o tipo certo, instancia durante o download", async () => {
        answer(reply(manifest), new Response("x", { headers: { "content-type": "application/wasm" } }))
        const stream = vi.spyOn(WebAssembly, "instantiateStreaming").mockResolvedValue({ instance: { exports: fakeExports() } } as never)
        expect(await reason()).toBe("ok")
        expect(stream).toHaveBeenCalledOnce()
    })
    it.each([
        ["network", [new TypeError("offline")]],
        ["network", [reply("", 503)]],
        ["artifact", [reply("", 404)]],
        ["artifact", [reply("<html>")]],
        ["artifact", [reply({ abi: 1, file: "../../outro.wasm" })]],
        ["version", [reply({ ...manifest, abi: 2 })]],
        ["artifact", [reply(manifest), reply("", 404)]],
        ["artifact", [reply(manifest), reply("não é wasm")]],
    ])("falha com %s", async (expected, replies) => {
        answer(...replies)
        expect(await reason()).toBe(expected)
    })
    it("sem WebAssembly, nem tenta baixar", async () => {
        const fetch = answer()
        vi.stubGlobal("WebAssembly", undefined)
        expect(await reason()).toBe("unsupported")
        expect(fetch).not.toHaveBeenCalled()
    })
    it("desiste no prazo", async () => {
        vi.useFakeTimers()
        vi.stubGlobal("fetch", () => new Promise(() => {}))
        const result = reason()
        await vi.advanceTimersByTimeAsync(LOAD_TIMEOUT)
        expect(await result).toBe("timeout")
    })
})

describe("escolha do motor", () => {
    let preference: Record<Capability, Preference>, loads: { resolve: (core: EngineCore) => void; reject: (error: unknown) => void }[]
    const onOperation = vi.fn(),
        onFailure = vi.fn()
    let runtime: EngineRuntime
    beforeEach(() => {
        vi.clearAllMocks()
        preference = { grid: "auto", measurement: "auto", collision: "auto", map: "auto", movement: "auto", light: "auto", sight: "auto", fog: "auto", compose: "auto" }
        loads = []
        runtime = new EngineRuntime({
            classic: classicCore,
            preference: (c) => preference[c],
            load: () => new Promise((resolve, reject) => loads.push({ resolve, reject })),
            onOperation,
            onFailure,
        })
    })
    const ready = async (core = createWasmCore(fakeExports())) => {
        const done = runtime.request()
        loads.at(-1)!.resolve(core)
        await done
    }

    it("responde no clássico enquanto carrega, e pedidos juntos dividem um carregamento", async () => {
        expect(loads).toHaveLength(0)
        expect(runtime.use("grid", cell)).toEqual({ x: 1, y: 0 })
        runtime.use("measurement", () => 0)
        void runtime.request()
        expect(loads).toHaveLength(1)
        expect(runtime.snapshot().grid).toEqual({ phase: "loading", reason: null, effective: "classic" })
        await ready()
        expect(loads).toHaveLength(1)
        expect(runtime.use("grid", cell)).toEqual({ x: 1, y: 0 })
        expect(runtime.snapshot()).toMatchObject({ version: "1.2.3", grid: { phase: "ready", effective: "rust" }, measurement: { effective: "classic" } })
        expect(onFailure).not.toHaveBeenCalled()
    })
    it("com tudo em Clássico, e no que só é exibido, nada é baixado", () => {
        runtime.use("measurement", cell, true)
        preference = { grid: "classic", measurement: "classic", collision: "classic", map: "classic", movement: "classic", light: "classic", sight: "classic", fog: "classic", compose: "classic" }
        runtime.begin()
        runtime.use("grid", cell)
        expect(loads).toHaveLength(0)
    })
    it("a escolha e o fim do carregamento só valem no gesto seguinte", async () => {
        runtime.begin()
        await ready()
        runtime.use("grid", cell)
        expect(runtime.kind("grid")).toBe("classic")
        runtime.end()
        runtime.begin()
        preference.grid = "classic"
        runtime.use("grid", cell)
        expect(runtime.snapshot().grid.effective).toBe("rust")
        runtime.end()
        expect(runtime.kind("grid")).toBe("classic")
        expect(runtime.kind("measurement")).toBe("rust")
    })
    it("o mapa não entra no gesto: nem o começo da régua o fixa, nem a falha dele mexe nela", async () => {
        const view = { width: 1500, height: 700, x: 0, y: 0, zoom: 0.5, viewWidth: 400, viewHeight: 400, density: 1 },
            plan = (core: EngineCore) => core.map.plan(view, null).level
        let broken = false
        const base = fakeExports() as unknown as Record<string, (...n: number[]) => number>
        runtime.begin()
        await ready(createWasmCore({ ...base, meridiano_map_plan: (...n: number[]) => (broken ? 0 : base.meridiano_map_plan(...n)) } as never))
        runtime.use("grid", cell)
        expect(runtime.use("map", plan)).toBe(1)
        expect(runtime.snapshot()).toMatchObject({ grid: { effective: "classic" }, map: { effective: "rust" } })
        runtime.end()
        runtime.begin()
        broken = true
        expect(runtime.use("map", plan)).toBe(1)
        runtime.use("grid", cell)
        expect(runtime.snapshot()).toMatchObject({ grid: { phase: "ready", effective: "rust" }, map: { phase: "failed", reason: "result", effective: "classic" } })
    })
    it("o gesto só carrega e só prende as capacidades que usa", async () => {
        preference = { grid: "classic", measurement: "classic", collision: "auto", map: "auto", movement: "auto", light: "auto", sight: "auto", fog: "auto", compose: "auto" }
        runtime.begin(["grid", "measurement"])
        runtime.begin(["collision"], true)
        expect(loads).toHaveLength(0)
        await ready()
        runtime.end(["grid", "measurement"])
        expect(runtime.kind("collision")).toBe("classic")
        runtime.end(["collision"])
        expect(runtime.kind("collision")).toBe("rust")
    })
    it("a falha no meio do gesto refaz a conta na hora, uma vez, e só naquele recurso", async () => {
        await ready(createWasmCore(fakeExports({ meridiano_grid_cell: () => { throw new Error("trap") } })))
        runtime.begin()
        expect(runtime.use("grid", cell)).toEqual({ x: 1, y: 0 })
        expect(runtime.use("grid", cell)).toEqual({ x: 1, y: 0 })
        expect(onFailure.mock.calls).toEqual([[{ capabilities: ["grid"], loading: false, fallback: true }]])
        expect(runtime.snapshot()).toMatchObject({ grid: { phase: "failed", reason: "execution", effective: "classic" }, measurement: { phase: "ready" } })
        expect(onOperation.mock.calls.map(([c, kind]) => [c, kind])).toEqual([["grid", "classic"], ["grid", "classic"]])
        // Só a conta em que o Rust falhou é recuperação.
        expect(onOperation.mock.calls.map(([, , , recovered]) => recovered)).toEqual([true, false])
    })
    it("depois de falhar, só tenta de novo quando pedem", async () => {
        const first = runtime.request()
        loads[0].reject(new EngineFailure("network"))
        await first
        expect(onFailure.mock.calls).toEqual([[{ capabilities: ["grid", "measurement", "collision", "map", "movement", "light", "sight", "fog", "compose"], loading: true, fallback: false }]])
        runtime.begin()
        runtime.use("grid", cell)
        runtime.end()
        expect(loads).toHaveLength(1)
        const again = runtime.retry()
        loads[1].resolve(createWasmCore(fakeExports()))
        await again
        expect(runtime.snapshot().grid).toMatchObject({ phase: "ready", reason: null })
    })
    it("sem uma capacidade no binário, a outra segue no Rust", async () => {
        await ready(createWasmCore(fakeExports({ meridiano_trail_push: undefined })))
        expect(runtime.snapshot()).toMatchObject({ grid: { phase: "ready" }, measurement: { phase: "failed", reason: "capability" } })
        expect([runtime.kind("grid"), runtime.kind("measurement")]).toEqual(["rust", "classic"])
    })
    it("ao sair da mesa, solta o núcleo e ignora o carregamento que terminar depois", async () => {
        const late = runtime.request()
        runtime.dispose()
        loads[0].resolve(createWasmCore(fakeExports()))
        await late
        expect(runtime.memory()).toBeNull()
        expect(runtime.snapshot()).toMatchObject({ version: null, grid: { phase: "idle" } })
        await ready()
        expect(runtime.memory()).toBe(131072)
        runtime.dispose()
        expect(runtime.memory()).toBeNull()
    })
})
