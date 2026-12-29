/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { classicCore } from "@/features/campaigns/engine/classic"
import { COMPARE_MS } from "@/features/campaigns/engine/light"
import { TableEngine } from "@/features/campaigns/engine/measurement"
import type { EngineCore, Lamp, LightRect, LightTone } from "@/features/vtt-engine/contracts"
import { setEnginePreference } from "@/features/vtt-engine/preferences"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { fakeExports } from "./fake-wasm"
import { checkLight, lights, segment } from "./light-vectors"

const tone: LightTone = { base: 0, level: 0.42, floor: 0.42, color: [1, 1, 1] }
const lamp = (x: number, color = [1, 1, 1]): Lamp => ({ origin: { x, y: 10.5 }, radius: 30, bright: 15, power: 1, color, direction: 0, angle: 360 })
const wall = segment([20, -50, 20, 50])
const rect: LightRect = [0, 0, 40, 20]
type Fake = Record<string, (...n: number[]) => number>
function patched(name: string, make: (real: (...n: number[]) => number) => (...n: number[]) => unknown) {
    const base = fakeExports() as unknown as Fake
    return createWasmCore({ ...base, [name]: make(base[name]) } as unknown as WebAssembly.Exports)
}

describe("referência congelada da luz", () => {
    it("o TypeScript responde exatamente o que está nos vetores", () => checkLight(classicCore))
    it("os vetores guardam o que a regra manda", () => {
        const rows = (name: string) => lights.find((c) => c.name === name)!.rows
        expect(rows("cores sobrepostas em outra ordem")).toEqual(rows("cores sobrepostas"))
        for (const free of ["parede invisível não faz sombra", "beirada do vazio não faz sombra"]) expect(rows(free), free).toEqual(rows("tocha no escuro"))
        for (const shut of ["porta fechada", "porta aberta e trancada"]) expect(rows(shut), shut).toEqual(rows("parede fechada"))
        expect(rows("porta aberta")).not.toEqual(rows("parede fechada"))
        expect(new Set(rows("sem fontes, no escuro").join("").match(/../g))).toEqual(new Set(["6b"]))
    })
})

describe("adaptador da luz", () => {
    it("entrega o mesmo que a referência e sobrevive ao crescimento da memória", () => {
        const core = createWasmCore(fakeExports())
        checkLight(core)
        const before = core.memory(),
            field = core.light.prepare([wall])
        const small = field.master([lamp(10.5)], tone, rect, 1).data.slice()
        const large = field.master([lamp(10.5)], tone, [0, 0, 256, 256], 1)
        expect(core.memory()).toBeGreaterThan(before!)
        expect(large.data).toEqual(classicCore.light.prepare([wall]).master([lamp(10.5)], tone, [0, 0, 256, 256], 1).data)
        // O recorte entregue é uma cópia: a conta seguinte não o altera.
        field.master([], tone, [0, 0, 256, 256], 1)
        expect(large.data[(10 * 256 + 10) * 4]).toBe(255)
        expect(field.master([lamp(10.5)], tone, rect, 1).data).toEqual(small)
    })
    it("recusa um recorte com pontos do interior não escritos", () => {
        const base = fakeExports() as unknown as Fake & { memory: WebAssembly.Memory },
            core = createWasmCore({ ...base, meridiano_light_master: (...n: number[]) => {
                const at = base.meridiano_light_master(...n)
                new Uint8Array(base.memory.buffer, at + 400, 40).fill(0)
                return at
            } } as unknown as WebAssembly.Exports)
        expect(() => core.light.prepare([]).master([lamp(10.5)], tone, rect, 1)).toThrow(expect.objectContaining({ reason: "result" }))
    })
    it("só reescreve paredes, fontes e ambiente quando mudam", () => {
        const base = fakeExports() as unknown as Fake,
            spies = Object.fromEntries(["walls", "lamps", "tone"].map((name) => [`meridiano_light_${name}`, vi.fn(base[`meridiano_light_${name}`])])),
            core = createWasmCore({ ...base, ...spies } as unknown as WebAssembly.Exports)
        const counts = () => Object.values(spies).map((spy) => spy.mock.calls.length)
        for (const spy of Object.values(spies)) spy.mockClear()
        const field = core.light.prepare([wall]),
            [a, b] = [lamp(10.5), lamp(30.5)]
        for (let i = 0; i < 5; i++) field.master([a, b], tone, [i * 40, 0, 40, 20], 1)
        expect(counts()).toEqual([1, 1, 1])
        field.master([a, lamp(31.5)], tone, rect, 1)
        expect(counts()).toEqual([1, 2, 1])
        // Outro mapa aberto troca a geometria; na volta, tudo é reposto.
        const other = core.light.prepare([])
        other.master([a], tone, rect, 1)
        expect(field.master([a], tone, rect, 1).data).toEqual(classicCore.light.prepare([wall]).master([a], tone, rect, 1).data)
        expect(counts()[0]).toBe(3)
    })
    it("recusa endereço fora da memória, recorte vazio e entrada recusada", () => {
        const run = (core: EngineCore) => () => core.light.prepare([]).master([lamp(10.5)], tone, rect, 1)
        for (const address of [0, 1 << 30]) expect(run(patched("meridiano_light_master", () => () => address)), String(address)).toThrow(expect.objectContaining({ reason: "result" }))
        // Aponta para um trecho zerado: seria uma mancha transparente no mapa.
        expect(run(patched("meridiano_light_master", () => () => 60000))).toThrow(expect.objectContaining({ reason: "result" }))
        for (const name of ["walls", "lamps", "tone"]) expect(run(patched(`meridiano_light_${name}`, () => () => 0)), name).toThrow(expect.objectContaining({ reason: "result" }))
        expect(run(patched("meridiano_light_buffer", () => () => 4))).toThrow(expect.objectContaining({ reason: "result" }))
    })
    it("binário anterior, sem luz, continua servindo ao resto; luz errada reprova no teste curto", () => {
        const old = createWasmCore(fakeExports({ meridiano_capability: (code: number) => Number(code < 4), meridiano_light_master: undefined }))
        expect([old.problem("grid"), old.problem("collision"), old.problem("map"), old.problem("light")]).toEqual([null, null, null, "capability"])
        expect(createWasmCore(fakeExports()).problem("light")).toBeNull()
        const leaky = patched("meridiano_light_walls", (real) => () => real(0))
        expect([leaky.problem("light"), leaky.problem("collision")]).toEqual(["artifact", null])
    })
})

describe("luz da mesa", () => {
    let engine: TableEngine, leave: () => void, load: ReturnType<typeof vi.fn<() => Promise<EngineCore>>>, clock: number
    const mount = (core: EngineCore = createWasmCore(fakeExports())) => {
        load = vi.fn(async () => core)
        engine = new TableEngine(load)
        leave = engine.enter()
    }
    const open = () => {
        const scene = engine.light.open()
        scene.walls([wall])
        return scene
    }
    const expected = (area = rect) => classicCore.light.prepare([wall]).master([lamp(10.5)], tone, area, 1).data
    const ask = (scene = open(), area = rect) => scene.tile([lamp(10.5)], tone, area, 1).data
    const state = () => engine.runtime.snapshot().light
    beforeEach(() => {
        clock = 0
        localStorage.clear()
        setEnginePreference("light", "auto")
        vi.spyOn(performance, "now").mockImplementation(() => (clock += 1))
        mount()
    })
    afterEach(() => {
        leave()
        setEnginePreference("light", "auto")
        vi.restoreAllMocks()
    })

    it("carrega no primeiro recorte, responde no clássico enquanto espera e troca no recorte seguinte", async () => {
        const scene = open()
        expect(load).not.toHaveBeenCalled()
        expect(ask(scene)).toEqual(expected())
        expect(load).toHaveBeenCalledOnce()
        expect(state().effective).toBe("classic")
        await engine.runtime.request()
        // Um gesto da régua em curso não prende a luz.
        engine.begin("ruler")
        expect(ask(scene)).toEqual(expected())
        expect(state().effective).toBe("rust")
        engine.end()
    })
    it("em Clássico, a luz não pede o motor Rust", () => {
        setEnginePreference("light", "classic")
        ask()
        expect(load).not.toHaveBeenCalled()
    })
    it("a porta que abre vale no recorte seguinte, nos dois motores", async () => {
        const scene = open(),
            free = classicCore.light.prepare([]).master([lamp(10.5)], tone, rect, 1).data
        for (const kind of ["classic", "rust"]) {
            scene.walls([wall])
            expect(ask(scene), kind).toEqual(expected())
            scene.walls([])
            expect(ask(scene), kind).toEqual(free)
            await engine.runtime.request()
        }
    })
    it("a falha no meio refaz o mesmo recorte no clássico e não derruba os outros recursos", async () => {
        let broken = false
        leave()
        mount(patched("meridiano_light_master", (real) => (...n) => {
            if (broken) throw new Error("trap")
            return real(...n)
        }))
        await engine.runtime.request()
        const scene = open()
        ask(scene)
        broken = true
        expect(ask(scene)).toEqual(expected())
        expect(state()).toMatchObject({ phase: "failed", reason: "execution", effective: "classic" })
        expect(["grid", "measurement", "collision", "map"].map((c) => engine.runtime.kind(c as "grid"))).toEqual(["rust", "rust", "rust", "rust"])
        expect(engine.lightChecks.snapshot()).toMatchObject({ failures: 1, fallbacks: 1, diverged: 0 })
        expect([engine.usage.snapshot().fallbacks, engine.collisionUsage.snapshot().fallbacks]).toEqual([0, 0])
        expect(scene.era).toBe(0)
        broken = false
        await engine.runtime.retry()
        expect(ask(scene)).toEqual(expected())
        expect(state().effective).toBe("rust")
    })
    it("confere só de tempos em tempos e, na divergência, vale o clássico e o que já foi pintado é descartado", async () => {
        let wrong = false
        leave()
        mount(patched("meridiano_light_walls", (real) => (n) => real(wrong ? 0 : n)))
        await engine.runtime.request()
        const scene = open()
        for (let i = 0; i < 20; i++) ask(scene)
        expect(engine.lightChecks.snapshot()).toMatchObject({ compared: 1, diverged: 0 })
        wrong = true
        scene.walls([wall])
        clock += COMPARE_MS
        expect(ask(scene)).toEqual(expected())
        expect(engine.lightChecks.snapshot()).toEqual({ compared: 2, diverged: 1, failures: 1, fallbacks: 1 })
        expect(state()).toMatchObject({ phase: "failed", reason: "divergence", effective: "classic" })
        expect(scene.era).toBe(1)
    })
    it("a conferência percorre todos os trechos de um recorte grande", async () => {
        const area: LightRect = [0, 0, 256, 256],
            asked = new Set<string>()
        await engine.runtime.request()
        const prepare = classicCore.light.prepare
        // O binário de mentira usa o próprio clássico, mas só no recorte inteiro.
        vi.spyOn(classicCore.light, "prepare").mockImplementation((walls) => {
            const field = prepare(walls)
            return { ...field, master: (lamps, tone, part, step) => (part[2] === 64 && asked.add(part.join()), field.master(lamps, tone, part, step)) }
        })
        const scene = open()
        for (let i = 0; i < 16; i++) {
            ask(scene, area)
            clock += COMPARE_MS
        }
        expect(asked.size).toBe(16)
        expect(engine.lightChecks.snapshot().diverged).toBe(0)
    })
    it("confere o próprio recorte desenhado: erro só no recorte grande, com alfa intacto, não passa", async () => {
        const area: LightRect = [0, 0, 256, 256],
            real = createWasmCore(fakeExports()),
            prepare = real.light.prepare
        let wrong = false
        leave()
        mount({ ...real, light: { prepare: (walls) => {
            const field = prepare(walls)
            return { ...field, master: (lamps, tone, part, step) => {
                const tile = field.master(lamps, tone, part, step)
                // Uma faixa do interior sai preta; uma chamada menor responderia certo.
                if (wrong && part[2] === 256) for (let i = (4 * 256 + 4) * 4; i < (4 * 256 + 250) * 4; i++) if (i % 4 !== 3) tile.data[i] = 0
                return tile
            } }
        } } })
        await engine.runtime.request()
        const scene = open()
        wrong = true
        expect(ask(scene, area)).toEqual(expected(area))
        expect(engine.lightChecks.snapshot()).toMatchObject({ compared: 1, diverged: 1 })
        expect([state().reason, scene.era]).toEqual(["divergence", 1])
    })
    it("um arredondamento diferente só no trecho conferido não derruba o Rust: decide o recorte inteiro", async () => {
        await engine.runtime.request()
        const prepare = classicCore.light.prepare
        vi.spyOn(classicCore.light, "prepare").mockImplementation((walls) => {
            const field = prepare(walls)
            return { ...field, master: (lamps, tone, part, step) => {
                const tile = field.master(lamps, tone, part, step)
                if (part[2] === 64) tile.data[0] ^= 1
                return tile
            } }
        })
        ask(open(), [0, 0, 256, 256])
        expect(engine.lightChecks.snapshot()).toMatchObject({ compared: 1, diverged: 0 })
        expect(state().effective).toBe("rust")
    })
    it("trocar as paredes mantém os buffers da conta; sem luz ou sem a cena, o núcleo solta tudo", async () => {
        leave()
        const clear = vi.fn()
        mount(patched("meridiano_light_clear", (real) => () => (clear(), real())))
        await engine.runtime.request()
        const scene = open()
        ask(scene)
        clear.mockClear()
        // A porta abre e fecha com a tocha acesa.
        for (const walls of [[], [wall], []]) {
            scene.walls(walls)
            expect(ask(scene)).toEqual(classicCore.light.prepare(walls).master([lamp(10.5)], tone, rect, 1).data)
        }
        expect(state().effective).toBe("rust")
        expect(clear).not.toHaveBeenCalled()
        // A última tocha apaga: solta uma vez, e os quadros seguintes não repetem.
        scene.rest()
        scene.rest()
        expect(clear).toHaveBeenCalledOnce()
        // Acesa de novo, a conta volta certa. A porta muda e a cena fecha sem nenhum recorte novo.
        expect(ask(scene)).toEqual(classicCore.light.prepare([]).master([lamp(10.5)], tone, rect, 1).data)
        scene.walls([wall])
        scene.release()
        expect(clear).toHaveBeenCalledTimes(2)
    })
    it.each([
        ["recusadas", "meridiano_light_walls", () => 0],
        ["com erro", "meridiano_light_walls", () => { throw new Error("trap") }],
        ["sem espaço na entrada", "meridiano_light_buffer", () => 0],
    ])("paredes novas %s depois de um recorte válido: a sombra sai no clássico e o núcleo solta os buffers", async (_, name, fail) => {
        leave()
        let broken = false
        const base = fakeExports() as unknown as Fake,
            clear = vi.fn(base.meridiano_light_clear)
        mount(createWasmCore({ ...base, meridiano_light_clear: clear, [name]: (...n: number[]) => (broken ? fail() : base[name](...n)) } as unknown as WebAssembly.Exports))
        await engine.runtime.request()
        const scene = open()
        ask(scene)
        expect(state().effective).toBe("rust")
        clear.mockClear()
        broken = true
        scene.walls([])
        expect(ask(scene)).toEqual(classicCore.light.prepare([]).master([lamp(10.5)], tone, rect, 1).data)
        expect(state()).toMatchObject({ phase: "failed", effective: "classic" })
        expect(clear).toHaveBeenCalledOnce()
        scene.rest()
        expect(() => scene.release()).not.toThrow()
        expect(clear).toHaveBeenCalledOnce()
    })
    it("fechar um mapa solta a luz dele mesmo com o núcleo em falha", async () => {
        leave()
        const clear = vi.fn(() => { throw new Error("trap") })
        mount(patched("meridiano_light_clear", () => clear))
        await engine.runtime.request()
        const scene = open()
        ask(scene)
        clear.mockClear()
        expect(() => scene.release()).not.toThrow()
    })
})
