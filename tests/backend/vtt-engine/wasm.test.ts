import { existsSync, readFileSync } from "node:fs"
import { beforeAll, describe, expect, it } from "vitest"
import { capabilityVersions, ENGINE_ABI, type EngineCore } from "@/features/vtt-engine/contracts"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { checkMapVectors, checkVectors } from "./vectors"

/**
 * O binário de verdade, gerado por `pnpm engine:build`. Quem garante que ele existe é o job do motor no CI, com `MERIDIANO_REQUIRED`;
 * nos shards do Vitest e em máquina sem o alvo WASM, o arquivo se pula.
 */
const path = "public/engine/manifest.json"
describe.skipIf(!existsSync(path) && !process.env.MERIDIANO_REQUIRED)("Meridiano compilado", () => {
    let core: EngineCore, manifest: { abi: number; version: string; file: string; capabilities: object }, bytes: Buffer
    beforeAll(async () => {
        manifest = JSON.parse(readFileSync(path, "utf8"))
        bytes = readFileSync(`public/engine/${manifest.file}`)
        core = createWasmCore((await WebAssembly.instantiate(new Uint8Array(bytes), {})).instance.exports)
    })

    it("o manifesto, a aplicação e o binário falam a mesma versão", () => {
        expect(manifest).toMatchObject({ name: "meridiano", abi: ENGINE_ABI, capabilities: capabilityVersions })
        expect(manifest.version).toBe(core.version)
        expect([core.problem("grid"), core.problem("measurement"), core.problem("map")]).toEqual([null, null, null])
    })
    it("responde exatamente o mesmo que o TypeScript", () => {
        checkVectors(core)
        checkMapVectors(core)
    })
    it("é pequeno e reserva pouca memória", () => {
        expect(bytes.length).toBeLessThan(64 * 1024)
        expect(core.memory()).toBeLessThanOrEqual(512 * 1024)
    })
    it("recusa valores inválidos e continua respondendo", () => {
        const grid = { x: 0, y: 0, size: 70, rotation: 0 }
        expect(() => core.grid.cell(grid, { x: NaN, y: 0 })).toThrow()
        expect(() => core.grid.cell({ ...grid, size: 0 }, { x: 1, y: 1 })).toThrow()
        expect(core.grid.cell(grid, { x: 71, y: -1 })).toEqual({ x: 1, y: -1 })
    })
})
