import { existsSync, readFileSync } from "node:fs"
import { beforeAll, describe, expect, it } from "vitest"
import { capabilities, capabilityVersions, ENGINE_ABI, type EngineCore } from "@/features/vtt-engine/contracts"
import { loadServerCore } from "@/features/vtt-engine/server/wasm-loader"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { checkCollision } from "./collision-vectors"
import { checkMovement } from "./movement-vectors"
import { checkLight } from "./light-vectors"
import { checkCompose } from "./compose-vectors"
import { checkFog } from "./fog-vectors"
import { checkSight } from "./sight-vectors"
import { checkMapVectors, checkVectors } from "./vectors"

/**
 * O binário de verdade, gerado por `pnpm engine:build`. Quem garante que ele existe é o job do motor no CI, com `MERIDIANO_REQUIRED`;
 * nos shards do Vitest e em máquina sem o alvo WASM, o arquivo se pula.
 */
const path = "public/engine/manifest.json"
describe.skipIf(!existsSync(path) && !process.env.MERIDIANO_REQUIRED)("Meridiano compilado", () => {
    let core: EngineCore, manifest: { abi: number; version: string; file: string; capabilities: object }, bytes: Buffer
    const load = async () => createWasmCore((await WebAssembly.instantiate(new Uint8Array(bytes), {})).instance.exports)
    beforeAll(async () => {
        manifest = JSON.parse(readFileSync(path, "utf8"))
        bytes = readFileSync(`public/engine/${manifest.file}`)
        core = await load()
    })

    it("o manifesto, a aplicação e o binário falam a mesma versão", () => {
        expect(manifest).toMatchObject({ name: "meridiano", abi: ENGINE_ABI, capabilities: capabilityVersions })
        expect(manifest.version).toBe(core.version)
        expect(capabilities.map((c) => core.problem(c))).toEqual(capabilities.map(() => null))
    })
    it("responde exatamente o mesmo que o TypeScript", () => {
        checkVectors(core)
        checkMapVectors(core)
    })
    it("decide a colisão exatamente como o TypeScript", () => checkCollision(core))
    it("ilumina exatamente como o TypeScript, canal por canal", () => checkLight(core))
    it("enxerga exatamente como o TypeScript, ponto por ponto", () => checkSight(core))
    it("planeja a composição exatamente como o TypeScript", () => checkCompose(core))
    it("explora e lembra exatamente como o TypeScript, byte a byte, sem guardar memória demais", async () => {
        const own = await load()
        checkFog(own)
        const square = [{ x: 0, y: 0 }, { x: 0, y: 8192 }, { x: 8192, y: 8192 }, { x: 8192, y: 0 }]
        expect(own.fog.shape({ points: square, radius: 0 }, 8192, 8192).size).toBe(1024)
        expect(own.memory()).toBeLessThanOrEqual(4 * 1024 * 1024)
        expect(() => own.fog.shape({ points: [{ x: NaN, y: 1 }, { x: 1, y: 1 }, { x: 5, y: 9 }], radius: 0 }, 300, 300)).toThrow("Motor indisponível: result")
        checkFog(own)
    })
    it("a visão de uma mesa cheia cabe na memória, e a luz do mestre não a altera", async () => {
        const own = await load(),
            walls = Array.from({ length: 2500 }, (_, i) => ({ a: { x: i % 256, y: 40 + (i % 7) }, b: { x: (i % 256) + 3, y: 44 } })),
            at = (i: number) => ({ origin: { x: i * 8 + 0.5, y: 20.5 }, radius: 60, direction: 0, angle: 360 }),
            eyes = Array.from({ length: 12 }, (_, i) => ({ ...at(i), dark: 10 })),
            lamps = Array.from({ length: 30 }, (_, i) => ({ ...at(i), bright: 30, power: 1, color: [1, 0.7, 0.4] })),
            field = own.sight.prepare(walls)
        const first = field.area(eyes, lamps, [0, 0, 64, 64], 1)
        field.area(eyes, lamps, [0, 0, 256, 256], 1)
        own.light.prepare([]).channels(lamps, [0, 0, 64, 64], 1)
        expect(field.area(eyes, lamps, [0, 0, 64, 64], 1)).toEqual(first)
        expect(own.memory()).toBeLessThanOrEqual(32 * 1024 * 1024)
        field.release()
    })
    it("a luz de uma mesa cheia cabe na memória e sobrevive ao crescimento dela", async () => {
        const own = await load(),
            walls = Array.from({ length: 2500 }, (_, i) => ({ a: { x: i % 256, y: 40 + (i % 7) }, b: { x: (i % 256) + 3, y: 44 } })),
            lamps = Array.from({ length: 60 }, (_, i) => ({ origin: { x: i * 4 + 0.5, y: 20.5 }, radius: 60, bright: 30, power: 1, color: [1, 0.7, 0.4], direction: 0, angle: 360 })),
            tone = { base: 0, level: 0.42, floor: 0.42, color: [1, 1, 1] },
            field = own.light.prepare(walls)
        const first = field.master(lamps, tone, [0, 0, 64, 64], 1).data
        const { data } = field.master(lamps, tone, [0, 0, 256, 256], 1)
        expect(data.every((value, i) => i % 4 !== 3 || value === 255)).toBe(true)
        expect(field.master(lamps, tone, [0, 0, 64, 64], 1).data).toEqual(first)
        // O índice espacial continua respondendo depois do crescimento.
        expect(own.collision.prepare([{ a: { x: 5, y: -5 }, b: { x: 5, y: 5 } }]).crosses({ x: 0, y: 0 }, { x: 10, y: 0 })).toBe(true)
        // Cada fonte guarda as sombras das paredes ao alcance dela.
        expect(own.memory()).toBeLessThanOrEqual(32 * 1024 * 1024)
        field.release()
    })
    it("recusa o recorte cuja área dá a volta em 32 bits, na luz do mestre e na mistura", async () => {
        const { exports } = (await WebAssembly.instantiate(new Uint8Array(bytes), {})).instance,
            own = createWasmCore(exports),
            raw = exports as unknown as Record<string, (...n: number[]) => number>
        // Deixa paredes, fonte e ambiente configurados: a recusa só pode vir da área.
        own.light.prepare([]).master([{ origin: { x: 1, y: 1 }, radius: 5, bright: 5, power: 1, color: [1, 1, 1], direction: 0, angle: 360 }], { base: 0, level: 0.42, floor: 0.42, color: [1, 1, 1] }, [0, 0, 8, 8], 1)
        for (const name of ["meridiano_light_master", "meridiano_light_channels"]) {
            expect(raw[name](0, 0, 8, 8, 1), name).not.toBe(0)
            expect(raw[name](0, 0, 65536, 65536, 1), name).toBe(0)
            expect(raw[name](0, 0, 8, 8, 1), name).not.toBe(0)
        }
    })
    it("desloca, encaixa e interpola exatamente como o TypeScript", () => checkMovement(core))
    it("uma mesa cheia cabe na memória, e a geometria carregada continua valendo", () => {
        const wall = core.collision.prepare([{ a: { x: 5, y: -5 }, b: { x: 5, y: 5 } }]),
            space = core.movement.open(),
            upserts = Array.from({ length: 1000 }, (_, i) => ({ key: i + 1, group: 1, position: { x: i, y: 0 }, size: { width: 1, height: 1 } }))
        space.apply({ revision: 1, lot: 1, replace: true, upserts, removed: [] })
        expect(space.grab([upserts[999]])).toHaveLength(1000)
        expect(space.carry({ x: 1, y: 1 }).at(-1)).toEqual({ x: 999, y: 1 })
        expect(wall.crosses({ x: 0, y: 0 }, { x: 10, y: 0 })).toBe(true)
        expect(core.memory()).toBeLessThanOrEqual(2 * 1024 * 1024)
        space.clear()
    })
    it("o teto de paredes da mesa cabe na memória, e a grade continua respondendo", () => {
        const walls = Array.from({ length: 2500 }, (_, i) => ({ a: { x: i * 10, y: 100 }, b: { x: i * 10 + 10, y: 100 } })),
            index = core.collision.prepare(walls),
            token = { position: { x: 35, y: 35 }, rotation: 0, circle: true, size: { width: 1, height: 1 } },
            path = Array.from({ length: 902 }, (_, i) => ({ x: i, y: 0 }))
        expect(index.prefix([token], path, 70, { x: 0, y: 0 })).toBe(902)
        expect(index.prefix([token], [...path, { x: 901, y: 200 }], 70, { x: 0, y: 0 })).toBe(902)
        expect(core.memory()).toBeLessThanOrEqual(1024 * 1024)
        expect(core.grid.cell({ x: 0, y: 0, size: 70, rotation: 0 }, { x: 71, y: -1 })).toEqual({ x: 1, y: -1 })
        index.release()
    })
    it("o servidor carrega o mesmo arquivo, com uma instância por chamada", async () => {
        const [a, b] = await Promise.all([loadServerCore(), loadServerCore()]),
            wall = a.collision.prepare([{ a: { x: 5, y: -5 }, b: { x: 5, y: 5 } }]),
            open = b.collision.prepare([]),
            ends = [{ x: 0, y: 0 }, { x: 10, y: 0 }] as const
        expect([wall.crosses(...ends), open.crosses(...ends), wall.crosses(...ends)]).toEqual([true, false, true])
    })
    it("é pequeno e reserva pouca memória", async () => {
        expect(bytes.length).toBeLessThan(72 * 1024)
        // Instância nova: a memória não encolhe, e a dos testes acima já cresceu com o teto de paredes.
        expect((await load()).memory()).toBeLessThanOrEqual(512 * 1024)
    })
    it("recusa valores inválidos e continua respondendo", () => {
        const grid = { x: 0, y: 0, size: 70, rotation: 0 }
        expect(() => core.grid.cell(grid, { x: NaN, y: 0 })).toThrow()
        expect(() => core.grid.cell({ ...grid, size: 0 }, { x: 1, y: 1 })).toThrow()
        expect(core.grid.cell(grid, { x: 71, y: -1 })).toEqual({ x: 1, y: -1 })
    })
})
