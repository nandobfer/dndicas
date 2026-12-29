/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { restsOnWall, spatialIndex } from "@/features/campaigns/barriers/collision"
import { classicCore } from "@/features/campaigns/engine/classic"
import { COMPARE_MS } from "@/features/campaigns/engine/collision"
import { TableEngine } from "@/features/campaigns/engine/measurement"
import type { EngineCore } from "@/features/vtt-engine/contracts"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { checkCollision, collisions, segment } from "./collision-vectors"
import { fakeExports } from "./fake-wasm"

const origin = { x: 0, y: 0 }
const token = { position: { x: 35, y: 35 }, rotation: 0, circle: true, size: { width: 1, height: 1 } }
const wall: [number, number, number, number] = [105, -70, 105, 140]
const across = [{ x: 20, y: 0 }, { x: 140, y: 0 }]
type Fake = Record<string, (...n: number[]) => number>
/** Troca uma função do binário de mentira por outra que ainda pode chamar a original. */
function patched(name: string, make: (real: (...n: number[]) => number) => (...n: number[]) => unknown) {
    const base = fakeExports() as unknown as Fake
    return createWasmCore({ ...base, [name]: make(base[name]) } as unknown as WebAssembly.Exports)
}

describe("referência congelada da colisão", () => {
    it("o TypeScript decide exatamente o que está nos vetores", () => {
        checkCollision(classicCore)
        for (const c of collisions.passages) expect(c.tokens.map((t) => restsOnWall(t, c.cell, spatialIndex(c.walls.map(segment)))), c.name).toEqual(c.rests)
    })
    it("a visão só vê a parede comum; a passagem vê os três tipos", () => {
        for (const { name, blocking, sight, voids } of collisions.cuts) {
            if (name.includes("comum")) expect([sight, voids], name).toEqual([blocking, []])
            else expect(sight, name).toEqual([])
            if (name.includes("vazio")) expect(voids, name).toEqual(blocking)
        }
    })
})

describe("adaptador da colisão", () => {
    it("escreve as paredes uma vez e as repõe quando outra geometria tomou o lugar", () => {
        const load = vi.fn(),
            core = patched("meridiano_collision_load", (real) => (n) => (load(n), real(n)))
        // O teste curto do carregamento já trocou de paredes.
        load.mockClear()
        const closed = core.collision.prepare([segment(wall)]),
            open = core.collision.prepare([])
        for (let i = 0; i < 5; i++) expect(closed.prefix([token], across, 70, origin)).toBe(1)
        expect(load).toHaveBeenCalledTimes(1)
        expect(open.prefix([token], across, 70, origin)).toBe(2)
        expect(closed.prefix([token], across, 70, origin)).toBe(1)
        expect(load).toHaveBeenCalledTimes(3)
        closed.release()
        expect(closed.settle()).toBe(true)
    })
    it("recusa prefixo fora do caminho, geometria recusada e endereço fora da memória", () => {
        for (const answer of [-1, 3, 1.5, NaN]) {
            const core = patched("meridiano_collision_prefix", () => () => answer)
            expect(() => core.collision.prepare([]).prefix([token], across, 70, origin), String(answer)).toThrow(expect.objectContaining({ reason: "result" }))
        }
        expect(() => patched("meridiano_collision_load", () => () => 0).collision.prepare([]).settle()).toThrow(expect.objectContaining({ reason: "result" }))
        for (const address of [0, 4, 1 << 30])
            expect(() => patched("meridiano_collision_buffer", () => () => address).collision.prepare([]).settle()).toThrow(expect.objectContaining({ reason: "result" }))
    })
    it("binário anterior, sem colisão, continua servindo à grade e à régua", () => {
        const old = createWasmCore(fakeExports({ meridiano_capability: (code: number) => Number(code < 2), meridiano_collision_load: undefined }))
        expect([old.problem("grid"), old.problem("measurement"), old.problem("collision")]).toEqual([null, null, "capability"])
    })
    it("o teste curto reprova quem deixa atravessar", () => {
        expect(createWasmCore(fakeExports()).problem("collision")).toBeNull()
        expect(patched("meridiano_collision_prefix", () => (_, steps) => steps).problem("collision")).toBe("artifact")
    })
})

describe("colisão da mesa", () => {
    let engine: TableEngine, leave: () => void, load: ReturnType<typeof vi.fn<() => Promise<EngineCore>>>, clock: number
    const mount = (core: EngineCore = createWasmCore(fakeExports())) => {
        load = vi.fn(async () => core)
        engine = new TableEngine(load)
        leave = engine.enter()
    }
    const ask = (walls = engine.collision.walls([wall])) => walls.prefix([token], across, 70)
    const kind = () => engine.runtime.kind("collision")
    beforeEach(() => {
        clock = 0
        vi.spyOn(performance, "now").mockImplementation(() => (clock += 1))
        mount()
    })
    afterEach(() => {
        leave()
        vi.restoreAllMocks()
    })

    it("sem paredes não carrega; com paredes, o primeiro gesto carrega e o motor só troca no seguinte", async () => {
        const free = engine.collision.walls([], [])
        free.begin()
        expect(ask(free)).toBe(2)
        free.end()
        engine.collision.crosses([wall], [], origin, { x: 200, y: 0 })
        expect(load).not.toHaveBeenCalled()
        const walls = engine.collision.walls([wall])
        walls.begin()
        await engine.runtime.request()
        expect([ask(walls), kind()]).toEqual([1, "classic"])
        walls.end()
        walls.begin()
        expect([ask(walls), kind()]).toEqual([1, "rust"])
        walls.end()
        expect(load).toHaveBeenCalledOnce()
    })
    it("o gesto da colisão e o da régua não se misturam", async () => {
        const walls = engine.collision.walls([wall])
        walls.begin()
        await engine.runtime.request()
        engine.begin("ruler")
        engine.end()
        expect(kind()).toBe("classic")
        expect(engine.runtime.kind("grid")).toBe("rust")
        walls.end()
        expect(kind()).toBe("rust")
    })
    it("listas iguais reaproveitam o índice; porta que fecha troca o índice na hora", async () => {
        await engine.runtime.request()
        const opened = engine.collision.walls([], [])
        expect(ask(opened)).toBe(2)
        const closed = engine.collision.walls([wall], [])
        expect(closed).not.toBe(opened)
        expect(ask(closed)).toBe(1)
        expect(engine.collision.walls([[...wall]], undefined)).toBe(closed)
        expect(engine.collision.walls([], [wall])).not.toBe(closed)
        expect(engine.diagnostics.snapshot().passages.rust.indexing?.count).toBe(2)
    })
    it("falha no meio do gesto refaz a mesma conta no clássico, sem derrubar a régua", async () => {
        let broken = false
        leave()
        mount(patched("meridiano_collision_prefix", (real) => (...n) => {
            if (broken) throw new Error("trap")
            return real(...n)
        }))
        await engine.runtime.request()
        const walls = engine.collision.walls([wall])
        walls.begin()
        expect([ask(walls), kind()]).toEqual([1, "rust"])
        broken = true
        expect([ask(walls), kind()]).toEqual([1, "classic"])
        walls.end()
        expect(engine.runtime.kind("grid")).toBe("rust")
        expect(engine.collisionUsage.snapshot()).toMatchObject({ failures: 1, fallbacks: 1, diverged: 0 })
        expect(engine.usage.snapshot().fallbacks).toBe(0)
    })
    it("confere com o clássico só de tempos em tempos e, na divergência, vale o clássico", async () => {
        let wrong = false
        leave()
        mount(patched("meridiano_collision_prefix", (real) => (...n) => (wrong ? n[1] : real(...n))))
        await engine.runtime.request()
        for (let i = 0; i < 20; i++) ask()
        expect(engine.collisionUsage.snapshot()).toMatchObject({ compared: 1, diverged: 0 })
        wrong = true
        clock += COMPARE_MS
        expect(ask()).toBe(1)
        expect(engine.collisionUsage.snapshot()).toEqual({ compared: 2, diverged: 1, failures: 1, fallbacks: 1 })
        expect(engine.runtime.snapshot().collision).toMatchObject({ phase: "failed", reason: "divergence" })
        wrong = false
        await engine.runtime.retry()
        expect([ask(), kind()]).toEqual([1, "rust"])
    })
    it("separa as amostras por motor e por faixa e limpa tudo ao zerar", async () => {
        const many = Array.from({ length: 51 }, (_, i): typeof wall => [i, 900, i + 1, 900])
        ask(engine.collision.walls([], []))
        ask()
        await engine.runtime.request()
        ask(engine.collision.walls(many))
        const { classic, rust } = engine.diagnostics.snapshot().passages
        expect([classic.bands.none?.count, classic.bands.small?.count, rust.bands.medium?.count]).toEqual([1, 1, 1])
        engine.clear()
        const clean = engine.diagnostics.snapshot()
        expect([clean.passages.rust.bands.medium, clean.passages.rust.indexing, clean.operations.collision.rust]).toEqual([null, null, null])
        expect(engine.collisionUsage.snapshot().compared).toBe(0)
    })
})
