import { existsSync, readFileSync } from "node:fs"
import { beforeAll, describe, expect, it } from "vitest"
import { capabilities, capabilityVersions, ENGINE_ABI, type EngineCore } from "@/features/vtt-engine/contracts"
import { loadServerCore } from "@/features/vtt-engine/server/wasm-loader"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { checkCollision } from "./collision-vectors"
import { checkMovement } from "./movement-vectors"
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
        expect(capabilities.map((c) => core.problem(c))).toEqual([null, null, null, null, null])
    })
    it("responde exatamente o mesmo que o TypeScript", () => {
        checkVectors(core)
        checkMapVectors(core)
    })
    it("decide a colisão exatamente como o TypeScript", () => checkCollision(core))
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
        expect(bytes.length).toBeLessThan(64 * 1024)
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
