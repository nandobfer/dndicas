import { MongoMemoryReplSet } from "mongodb-memory-server"
import mongoose from "mongoose"
import { afterAll, beforeAll, expect, it, vi } from "vitest"
import { contains, emptyMask, mark } from "@/features/campaigns/exploration/mask"
import { Memories, Parts } from "@/features/campaigns/models/exploration"
import { applyMasks, explore, memoryFor, unpack } from "@/features/campaigns/server/exploration"
import type { RoomScene } from "@/features/campaigns/server/realtime/vision-scene"
import { projectScene } from "@/features/campaigns/server/vision-projection"
import { daylight, normal } from "@/features/campaigns/vision/schema"
import type { EngineCore } from "@/features/vtt-engine/contracts"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { fakeExports } from "../vtt-engine/fake-wasm"

const engine = vi.hoisted(() => ({ load: vi.fn() }))
const warn = vi.hoisted(() => vi.fn())
vi.mock("@/features/vtt-engine/server/wasm-loader", () => ({ loadServerCore: engine.load }))
vi.mock("@/lib/logger", async (original) => ({ ...(await original<object>()), loggerFor: () => ({ warn }) }))
vi.mock("@/features/campaigns/server/maps", () => ({ snapshot: async () => ({ asset: { _id: "image", width: 300, height: 256 } }) }))

let db: MongoMemoryReplSet
beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
    await Memories.createIndexes()
    await Parts.createIndexes()
}, 120000)
afterAll(async () => {
    await mongoose.disconnect()
    await db?.stop()
})

const source = { mapId: "m", mapVersionId: "v" },
    ambient = { ...daylight, shared: true, persistent: true },
    grid = { x: 0, y: 0, size: 10, rotation: 0, distance: 1.5, enabled: true }
/** Dois jogadores que compartilham a visão, cada um de um lado de uma parede. */
function scene(): RoomScene {
    const token = (id: string, x: number) => ({
            id, kind: "character", position: { x, y: 60 }, rotation: 0, size: { width: 1, height: 1 }, revision: 1, order: 0, owner: id,
            sight: { ...normal, range: 9, shared: true },
        }),
        access = (t: { owner: string }) => ({ public: true, responsible: t.owner, missing: false, view: { ...t } }),
        graph = { enabled: true, vertices: [{ id: "n", x: 150, y: 0 }, { id: "s", x: 150, y: 256 }], walls: [{ id: "w", a: "n", b: "s" }], doors: [], ambient },
        project = projectScene([token("a", 60), token("b", 240)] as never, access as never, graph as never, grid as never)
    return { members: ["a", "b"], ambient, stamp: "", sequence: 1, view: (id: string) => project(id) } as unknown as RoomScene
}
const at = (x: number, y: number) => y * 256 + x

it("a visão compartilhada grava e relê só o histórico do grupo, igual com e sem o Rust, e não toca nos individuais", async () => {
    let finish!: (core: EngineCore) => void
    engine.load.mockReturnValue(new Promise<EngineCore>((done) => (finish = done)))
    const core = createWasmCore(fakeExports()),
        discovered = vi.spyOn(core.fog, "discover")
    async function run(campaignId: string) {
        const scope = { campaignId, sceneId: "s" },
            own = emptyMask()
        mark(own, at(5, 200))
        await mongoose.connection.transaction(async (s) => {
            for (const memberId of ["a", "b"]) await applyMasks({ ...scope, assetId: "image", memberId }, "discover", new Map([["0:0", own]]), s)
        })
        const read = async (member: string, shared: boolean) => {
            const { manifest } = await memoryFor(scope, source, { ...ambient, shared }, member, 1, 1),
                { _id } = (await Memories.findOne({ ...scope, memberId: shared ? "shared" : member }).lean())!,
                rows = await Parts.find({ explorationId: String(_id) }).sort({ x: 1, y: 1 })
            return {
                parts: manifest.parts,
                tiles: rows.map((row) => [`${row.x}:${row.y}`, Buffer.from(unpack(row.automatic)).toString("base64"), Buffer.from(unpack(row.manual)).toString("base64")]),
            }
        }
        const alone = [await read("a", false), await read("b", false)]
        await mongoose.connection.transaction((s) => explore(scope, source as never, scene(), s))
        expect([await read("a", false), await read("b", false)]).toEqual(alone)
        expect((await Memories.distinct("memberId", scope)).sort()).toEqual(["a", "b", "shared"])
        const group = await read("a", true)
        expect(await read("b", true)).toEqual(group)
        return group
    }
    const classic = await run("classico")
    expect(discovered).not.toHaveBeenCalled()
    finish(core)
    await new Promise((done) => setImmediate(done))
    const rust = await run("rust")
    expect(discovered).toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
    expect(rust).toEqual(classic)
    // Os dois lados da parede: o que cada um descobriu sozinho está no histórico do grupo.
    const bits = new Uint8Array(Buffer.from(rust.tiles[0][1], "base64"))
    expect([at(60, 60), at(240, 60), at(5, 200)].map((n) => contains(bits, n))).toEqual([true, true, false])
})
