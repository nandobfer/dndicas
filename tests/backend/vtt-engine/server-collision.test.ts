import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, expect, it, vi } from "vitest"
import { RoomCollision } from "@/features/campaigns/server/engine/collision"
import { EngineFailure, type EngineCore } from "@/features/vtt-engine/contracts"
import { loadServerCore } from "@/features/vtt-engine/server/wasm-loader"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { fakeExports } from "./fake-wasm"

const token = { position: { x: 35, y: 35 }, rotation: 0, circle: true, size: { width: 1, height: 1 } }
const wall = { a: { x: 105, y: -70 }, b: { x: 105, y: 140 } }
const ask = (room: RoomCollision) => room.prefix([token], [{ x: 20, y: 0 }, { x: 140, y: 0 }], 70)
/** Núcleo que conta quantas consultas respondeu. */
function core(prefix?: (...n: number[]) => number) {
    const base = fakeExports() as unknown as Record<string, (...n: number[]) => number>,
        asked = vi.fn(prefix ?? base.meridiano_collision_prefix)
    const made = createWasmCore({ ...base, meridiano_collision_prefix: asked } as unknown as WebAssembly.Exports)
    return { made, asked }
}
const settled = () => new Promise((done) => setImmediate(done))
const folders: string[] = []
afterEach(() => folders.splice(0).forEach((folder) => rmSync(folder, { recursive: true })))

it("responde no clássico enquanto carrega e passa ao Rust com a geometria vigente", async () => {
    const ready = Promise.withResolvers<EngineCore>(),
        { made, asked } = core(),
        room = new RoomCollision(() => ready.promise)
    room.set([])
    room.set([wall])
    expect(ask(room)).toBe(1)
    ready.resolve(made)
    await settled()
    asked.mockClear()
    expect(ask(room)).toBe(1)
    room.set([])
    expect(ask(room)).toBe(2)
    room.set([wall])
    expect(ask(room)).toBe(1)
    expect(asked).toHaveBeenCalledTimes(3)
})
it("sala sem paredes não carrega o binário", () => {
    const load = vi.fn(async () => core().made),
        room = new RoomCollision(load)
    room.set([])
    expect(ask(room)).toBe(2)
    expect(load).not.toHaveBeenCalled()
})
it.each([
    ["ausente", async () => Promise.reject(new EngineFailure("artifact"))],
    ["sem a capacidade", async () => createWasmCore(fakeExports({ meridiano_capability: (code: number) => Number(code < 2) }))],
    ["que reprova no teste curto", async () => core((_, steps) => steps).made],
])("com o binário %s a sala segue no clássico", async (_, load) => {
    const room = new RoomCollision(load)
    room.set([wall])
    await settled()
    expect(ask(room)).toBe(1)
})
it("falha durante uma consulta refaz a conta e não volta ao Rust", async () => {
    const base = fakeExports() as unknown as Record<string, (...n: number[]) => number>
    let broken = false
    const asked = vi.fn((...n: number[]) => {
        if (broken) throw new Error("trap")
        return base.meridiano_collision_prefix(...n)
    })
    const room = new RoomCollision(async () => createWasmCore({ ...base, meridiano_collision_prefix: asked } as unknown as WebAssembly.Exports))
    room.set([wall])
    await settled()
    expect(ask(room)).toBe(1)
    broken = true
    asked.mockClear()
    expect([ask(room), ask(room)]).toEqual([1, 1])
    expect(asked).toHaveBeenCalledOnce()
})
it("sala fechada ignora o núcleo que chega depois", async () => {
    const ready = Promise.withResolvers<EngineCore>(),
        { made, asked } = core(),
        room = new RoomCollision(() => ready.promise)
    room.set([wall])
    room.close()
    ready.resolve(made)
    await settled()
    asked.mockClear()
    ask(room)
    expect(asked).not.toHaveBeenCalled()
})
it("o carregador diz por que falhou e tenta de novo depois", async () => {
    const folder = mkdtempSync(join(tmpdir(), "meridiano-"))
    folders.push(folder)
    const manifest = (data: object) => writeFileSync(join(folder, "manifest.json"), JSON.stringify(data)),
        file = "meridiano.0123456789abcdef.wasm"
    await expect(loadServerCore(folder)).rejects.toMatchObject({ reason: "artifact" })
    manifest({ abi: 99, file })
    await expect(loadServerCore(folder)).rejects.toMatchObject({ reason: "version" })
    manifest({ abi: 1, file: "../fora.wasm" })
    await expect(loadServerCore(folder)).rejects.toMatchObject({ reason: "artifact" })
    manifest({ abi: 1, file })
    writeFileSync(join(folder, file), "lixo")
    await expect(loadServerCore(folder)).rejects.toMatchObject({ reason: "artifact" })
})
