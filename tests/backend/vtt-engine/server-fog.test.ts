import { beforeEach, describe, expect, it, vi } from "vitest"
import { classicCore } from "@/features/campaigns/engine/classic"
import { daylight } from "@/features/campaigns/vision/schema"
import { OfficialFog } from "@/features/campaigns/server/engine/fog"
import { discover } from "@/features/campaigns/server/exploration"
import { projectScene } from "@/features/campaigns/server/vision-projection"
import type { EngineCore, FogEngine } from "@/features/vtt-engine/contracts"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { fakeExports } from "./fake-wasm"

vi.mock("@/features/campaigns/server/maps", () => ({}))
const warn = vi.hoisted(() => vi.fn())
vi.mock("@/lib/logger", async (original) => ({ ...(await original<object>()), loggerFor: () => ({ warn }) }))

const grid = { x: 0, y: 0, size: 10, rotation: 0, distance: 1.5, enabled: true }
const token = (id: string, x: number, owner: string) => ({
    id, kind: "character", position: { x, y: 60 }, rotation: 0, size: { width: 1, height: 1 }, revision: 1, order: 0, owner,
    sight: { enabled: true, suspended: false, shared: false, member: null, range: 18, dark: 6, angle: 360, direction: 0 },
    light: { enabled: id === "a", bright: 6, dim: 6, color: "#ffcc88", intensity: 1, angle: 360, direction: 0 },
})
/** Dois jogadores, cada um de um lado de uma parede, no escuro. */
function scene(level: "dark" | "dim" | "bright" = "dark") {
    const access = (t: { id: string; owner: string }) => ({ public: true, responsible: t.owner, missing: false, view: { ...t } }),
        graph = { enabled: true, vertices: [{ id: "n", x: 150, y: 0 }, { id: "s", x: 150, y: 400 }], walls: [{ id: "w", a: "n", b: "s" }], doors: [], ambient: { ...daylight, level, persistent: true } }
    return projectScene([token("a", 60, "a"), token("b", 240, "b")] as never, access as never, graph as never, grid as never)
}
const spied = (patch: Partial<EngineCore["fog"]> = {}): { core: EngineCore; fog: FogEngine } => {
    const core = createWasmCore(fakeExports()),
        fog = { ...core.fog, ...patch }
    for (const name of ["discover", "merge", "shape", "alpha"] as const) fog[name] = vi.fn(fog[name] as never) as never
    return { core: { ...core, fog }, fog }
}
async function ready(core: EngineCore) {
    const load = vi.fn(async () => core),
        official = new OfficialFog(load)
    official.merge(new Uint8Array(8192), new Uint8Array(8192))
    await vi.waitFor(() => expect(load).toHaveBeenCalled())
    await new Promise((done) => setImmediate(done))
    return { official, load }
}
const plain = (masks: Map<string, Uint8Array>) => [...masks].map(([key, bits]) => [key, Buffer.from(bits).toString("base64")])
const brush = { points: [{ x: 100, y: 250 }, { x: 300, y: 260 }], radius: 12 }

describe("exploração oficial", () => {
    beforeEach(() => warn.mockClear())

    it("a mesma perspectiva dá o mesmo histórico com e sem o Rust, isolada por jogador", async () => {
        const { core, fog } = spied(),
            { official } = await ready(core),
            alone = new OfficialFog(() => new Promise(() => {}))
        for (const level of ["dark", "dim", "bright"] as const) {
            const project = scene(level),
                [a, b] = ["a", "b"].map((id) => plain(discover(project(id), 300, 400, official)))
            expect(a).toEqual(plain(discover(project("a"), 300, 400, alone)))
            expect(b).toEqual(plain(discover(project("b"), 300, 400, alone)))
            expect(a).not.toEqual(b)
            expect(a.length).toBeGreaterThan(0)
        }
        expect(fog.discover).toHaveBeenCalled()
        expect(warn).not.toHaveBeenCalled()
    })
    it("não espera o motor: a primeira operação responde no clássico, e o carregamento é um só", async () => {
        let finish!: (core: EngineCore) => void
        const load = vi.fn(() => new Promise<EngineCore>((done) => (finish = done))),
            official = new OfficialFog(load),
            { core, fog } = spied()
        const expected = plain(classicCore.fog.shape(brush, 600, 400) as Map<string, Uint8Array>)
        expect(plain(official.shape(brush, 600, 400))).toEqual(expected)
        official.shape(brush, 600, 400)
        expect(load).toHaveBeenCalledOnce()
        finish(core)
        await new Promise((done) => setImmediate(done))
        expect(plain(official.shape(brush, 600, 400))).toEqual(expected)
        expect(fog.shape).toHaveBeenCalledOnce()
    })
    it.each(["discover", "merge", "shape", "alpha"] as const)("um ponto a mais em %s nunca chega ao banco, e o Rust sai de uso", async (name) => {
        const real = createWasmCore(fakeExports()).fog
        let wrong = false
        const spoil = (bits: Uint8Array | Uint8ClampedArray) => {
            if (wrong) bits[7] ^= 1
        }
        const { core, fog } = spied({
            [name]: (...args: never[]) => {
                const out = (real[name] as (...a: never[]) => unknown)(...args)
                if (out instanceof Map) spoil(out.values().next().value)
                else spoil(name === "merge" ? (out as { tile: Uint8Array }).tile : (out as Uint8Array))
                return out
            },
        } as never)
        const { official } = await ready(core)
        const run = () => {
            if (name === "discover") return plain(discover(scene()("a"), 300, 400, official))
            if (name === "shape") return plain(official.shape(brush, 600, 400))
            if (name === "merge") return official.merge(new Uint8Array(8192).fill(3), new Uint8Array(8192).fill(5))
            return official.alpha(new Uint8Array(8192).fill(5), 40, 30)
        }
        const right = run()
        wrong = true
        expect(run()).toEqual(right)
        expect(warn).toHaveBeenCalledExactlyOnceWith({ reason: "divergence" }, expect.any(String))
        const calls = vi.mocked(fog[name]).mock.calls.length
        expect(run()).toEqual(right)
        expect(fog[name]).toHaveBeenCalledTimes(calls)
    })
    it("exceção no motor e binário sem névoa caem no clássico sem falhar a operação", async () => {
        const trap = await ready(spied({ merge: () => { throw new Error("trap") } }).core)
        expect(trap.official.merge(new Uint8Array(8192), new Uint8Array(8192).fill(1))).toEqual({ tile: new Uint8Array(8192).fill(1), changed: true })
        const old = createWasmCore(fakeExports({ meridiano_capability: (code: number) => Number(code < 7) })),
            { official, load } = await ready(old)
        expect(official.merge(new Uint8Array(8192), new Uint8Array(8192)).changed).toBe(false)
        expect(load).toHaveBeenCalledOnce()
        expect(warn).toHaveBeenLastCalledWith({ reason: "capability" }, expect.any(String))
    })
    it("um arquivo que faltou é tentado de novo só depois da espera", async () => {
        const clock = vi.spyOn(performance, "now").mockReturnValue(1000)
        try {
            const load = vi.fn(async () => { throw new Error("sumiu") }),
                official = new OfficialFog(load),
                run = async () => {
                    official.merge(new Uint8Array(8192), new Uint8Array(8192))
                    await new Promise((done) => setImmediate(done))
                }
            await run()
            await run()
            expect(load).toHaveBeenCalledOnce()
            clock.mockReturnValue(62_000)
            await run()
            expect(load).toHaveBeenCalledTimes(2)
        } finally {
            clock.mockRestore()
        }
    })
    it("não altera o que foi lido do banco", async () => {
        const { official } = await ready(spied().core),
            stored = Buffer.alloc(8192, 1)
        expect(official.merge(stored, new Uint8Array(8192).fill(2)).tile[0]).toBe(3)
        expect(stored[0]).toBe(1)
    })
})
