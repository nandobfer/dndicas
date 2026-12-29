/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { classicCore } from "@/features/campaigns/engine/classic"
import { COMPARE_MS } from "@/features/campaigns/engine/light"
import { TableEngine } from "@/features/campaigns/engine/measurement"
import type { EngineCore, Lamp, LightRect, Watcher } from "@/features/vtt-engine/contracts"
import { setEnginePreference } from "@/features/vtt-engine/preferences"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { fakeExports } from "./fake-wasm"
import { segment } from "./light-vectors"
import { checkSight, sights } from "./sight-vectors"

const at = (x: number) => ({ origin: { x, y: 10.5 }, radius: 30, direction: 0, angle: 360 })
const eye = (x: number, dark = 5): Watcher => ({ ...at(x), dark })
const lamp = (x: number): Lamp => ({ ...at(x), bright: 15, power: 1, color: [1, 1, 1] })
const wall = segment([20, -50, 20, 50])
const rect: LightRect = [0, 0, 40, 20]
type Fake = Record<string, (...n: number[]) => number>
function patched(name: string, make: (real: (...n: number[]) => number) => (...n: number[]) => unknown) {
    const base = fakeExports() as unknown as Fake
    return createWasmCore({ ...base, [name]: make(base[name]) } as unknown as WebAssembly.Exports)
}
const result = expect.objectContaining({ reason: "result" })

describe("referência congelada da visão", () => {
    it("o TypeScript responde exatamente o que está nos vetores", () => checkSight(classicCore))
    it("os vetores guardam o que a regra manda", () => {
        const rows = (name: string) => sights.find((c) => c.name === name)!.rows.join("")
        expect(rows("sem observadores")).toMatch(/^0+$/)
        expect(rows("visão comum sem luz")).not.toContain("2")
        // A visão no escuro nunca passa do alcance da visão.
        expect(rows("visão no escuro maior que o alcance")).not.toContain("1")
        // O alcance no escuro vence nas duas ordens, no mesmo ponto.
        expect(rows("o que vê no escuro prevalece, primeiro")).toBe(rows("o que vê no escuro prevalece, por último"))
        expect(rows("porta aberta").replace(/0/g, "").length).toBeGreaterThan(rows("parede fechada").replace(/0/g, "").length)
    })
})

describe("adaptador da visão", () => {
    it("entrega o mesmo que a referência e sobrevive ao crescimento da memória", () => {
        const core = createWasmCore(fakeExports())
        checkSight(core)
        const field = core.sight.prepare([wall]),
            area: LightRect = [0, 0, 256, 256],
            before = core.memory(),
            large = field.area([eye(10.5)], [lamp(10.5)], area, 1)
        expect(core.memory()).toBeGreaterThan(before!)
        // O recorte entregue é uma cópia: a conta seguinte não o altera.
        field.area([], [], area, 1)
        expect(large).toEqual(classicCore.sight.prepare([wall]).area([eye(10.5)], [lamp(10.5)], area, 1))
    })
    it("só reescreve o que mudou, e uma perspectiva nunca lê os observadores da outra", () => {
        const base = fakeExports() as unknown as Fake,
            walls = vi.fn(base.meridiano_sight_walls),
            place = vi.fn(base.meridiano_sight_place),
            core = createWasmCore({ ...base, meridiano_sight_walls: walls, meridiano_sight_place: place } as unknown as WebAssembly.Exports),
            field = core.sight.prepare([wall]),
            [a, b, torch] = [eye(10.5), eye(12.5), lamp(10.5)]
        // O teste curto do núcleo também passa por aqui.
        walls.mockClear()
        place.mockClear()
        for (let i = 0; i < 5; i++) field.area([a], [torch], [i * 40, 0, 40, 20], 1)
        expect([walls.mock.calls.length, place.mock.calls]).toEqual([1, [[1, 1], [1, 0]]])
        field.area([b], [torch], rect, 1)
        expect(place).toHaveBeenCalledTimes(3)
        const other = core.sight.prepare([])
        expect(other.area([], [torch], rect, 1).mask.some(Boolean)).toBe(false)
        expect(field.area([b], [torch], rect, 1)).toEqual(classicCore.sight.prepare([wall]).area([b], [torch], rect, 1))
        expect(walls).toHaveBeenCalledTimes(3)
    })
    it("recusa endereço fora da memória, entrada recusada e valor de máscara desconhecido", () => {
        const run = (core: EngineCore) => () => core.sight.prepare([]).area([eye(10.5)], [lamp(10.5)], rect, 1)
        for (const name of ["area", "mask"]) for (const address of [0, 1 << 30]) expect(run(patched(`meridiano_sight_${name}`, () => () => address)), name).toThrow(result)
        for (const name of ["walls", "place"]) expect(run(patched(`meridiano_sight_${name}`, () => () => 0)), name).toThrow(result)
        const base = fakeExports() as unknown as Fake & { memory: WebAssembly.Memory }
        expect(run(createWasmCore({ ...base, meridiano_sight_mask: () => {
            const at = base.meridiano_sight_mask()
            new Uint8Array(base.memory.buffer)[at + 7] = 3
            return at
        } } as unknown as WebAssembly.Exports))).toThrow(result)
    })
    it("binário anterior, sem visão, continua servindo à luz; visão errada reprova no teste curto", () => {
        const old = createWasmCore(fakeExports({ meridiano_capability: (code: number) => Number(code < 6), meridiano_sight_area: undefined }))
        expect([old.problem("light"), old.problem("sight")]).toEqual([null, "capability"])
        const leaky = patched("meridiano_sight_walls", (real) => () => real(0))
        expect([leaky.problem("sight"), leaky.problem("light")]).toEqual(["artifact", null])
    })
})

describe("visão da mesa", () => {
    let engine: TableEngine, leave: () => void, load: ReturnType<typeof vi.fn<() => Promise<EngineCore>>>, clock: number
    const mount = (core: EngineCore = createWasmCore(fakeExports())) => {
        load = vi.fn(async () => core)
        engine = new TableEngine(load)
        leave = engine.enter()
    }
    const open = () => {
        const scene = engine.sight.open()
        scene.walls([wall])
        return scene
    }
    const pure = ({ mask, channels }: { mask: Uint8Array; channels: Float32Array }) => ({ mask, channels })
    const expected = (area = rect, walls = [wall]) => pure(classicCore.sight.prepare(walls).area([eye(10.5)], [lamp(10.5)], area, 1))
    const ask = (scene = open(), area = rect) => pure(scene.area([eye(10.5)], [lamp(10.5)], area, 1))
    const state = () => engine.runtime.snapshot().sight
    beforeEach(() => {
        clock = 0
        localStorage.clear()
        setEnginePreference("sight", "auto")
        vi.spyOn(performance, "now").mockImplementation(() => (clock += 1))
        mount()
    })
    afterEach(() => {
        leave()
        setEnginePreference("sight", "auto")
        vi.restoreAllMocks()
    })

    it("carrega no primeiro recorte, responde no clássico enquanto espera e troca no seguinte, com porta e tudo", async () => {
        const scene = open()
        expect(load).not.toHaveBeenCalled()
        for (const kind of ["classic", "rust"]) {
            scene.walls([wall])
            expect(ask(scene)).toEqual(expected())
            scene.walls([])
            expect(ask(scene)).toEqual(expected(rect, []))
            expect(state().effective).toBe(kind)
            await engine.runtime.request()
        }
        expect(load).toHaveBeenCalledOnce()
    })
    it("em Clássico, não pede o motor Rust", () => {
        setEnginePreference("sight", "classic")
        ask()
        expect(load).not.toHaveBeenCalled()
    })
    it("a falha refaz o mesmo recorte no clássico sem derrubar a luz do mestre", async () => {
        let broken = false
        leave()
        mount(patched("meridiano_sight_area", (real) => (...n) => {
            if (broken) throw new Error("trap")
            return real(...n)
        }))
        await engine.runtime.request()
        const scene = open()
        ask(scene)
        broken = true
        expect(ask(scene)).toEqual(expected())
        expect(state()).toMatchObject({ phase: "failed", reason: "execution", effective: "classic" })
        expect([engine.runtime.kind("light"), scene.era]).toEqual(["rust", 1])
        expect(engine.sightChecks.snapshot()).toMatchObject({ failures: 1, fallbacks: 1, diverged: 0 })
        expect(engine.lightChecks.snapshot()).toMatchObject({ failures: 0, fallbacks: 0 })
        broken = false
        await engine.runtime.retry()
        expect(ask(scene)).toEqual(expected())
        expect(state().effective).toBe("rust")
    })
    it.each(["mask", "channels"] as const)("na divergência em %s, vale o clássico e o que já foi pintado é descartado", async (what) => {
        const area: LightRect = [0, 0, 256, 256],
            real = createWasmCore(fakeExports())
        let wrong = false
        leave()
        mount({ ...real, sight: { prepare: (walls) => {
            const field = real.sight.prepare(walls)
            return { ...field, area: (...args) => {
                const tile = field.area(...args)
                if (wrong) tile[what].fill(2, 0, 6)
                return tile
            } }
        } } })
        await engine.runtime.request()
        const scene = open()
        for (let i = 0; i < 20; i++) ask(scene, area)
        expect(engine.sightChecks.snapshot()).toMatchObject({ compared: 1, diverged: 0 })
        wrong = true
        // Um trecho por vez: em até uma volta completa, o errado é encontrado.
        for (let i = 0; i < 16 && !scene.era; i++) {
            clock += COMPARE_MS
            ask(scene, area)
        }
        expect(ask(scene, area)).toEqual(expected(area))
        expect([state().reason, scene.era, engine.sightChecks.snapshot().diverged]).toEqual(["divergence", 1, 1])
    })
    it("fechar a perspectiva solta o que ela guardava, mesmo com o núcleo em falha", async () => {
        leave()
        const clear = vi.fn(() => { throw new Error("trap") })
        mount(patched("meridiano_sight_clear", () => clear))
        await engine.runtime.request()
        const scene = open()
        ask(scene)
        clear.mockClear()
        expect(() => scene.release()).not.toThrow()
    })
})
