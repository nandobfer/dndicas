import { expect, it, vi, beforeAll, afterAll } from "vitest"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import mongoose from "mongoose"
import { applyMasks, forget, memoryFor, unpack } from "@/features/campaigns/server/exploration"
import { Parts, Memories } from "@/features/campaigns/models/exploration"
import { contains, emptyMask, mark } from "@/features/campaigns/exploration/mask"
import { daylight } from "@/features/campaigns/vision/schema"
vi.mock("@/features/campaigns/server/maps", () => ({
    snapshot: async (_campaign: string, map: string) => ({ asset: { _id: map === "other" ? "other" : "image", width: 512, height: 256 } }),
}))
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
const scope = { campaignId: "campaign", sceneId: "scene" },
    id = { ...scope, assetId: "image", memberId: "a" }
const manifest = async (member: string, shared = false, sceneId = "scene") =>
    (await memoryFor({ ...scope, sceneId }, { mapId: "m", mapVersionId: "v" }, { ...daylight, persistent: true, shared }, member, 1, 1))
        .manifest
it("isola cenas e modos, preserva a união e revoga o vínculo", async () => {
    const bits = emptyMask()
    mark(bits, 3)
    const save = () => mongoose.connection.transaction((s) => applyMasks(id, "discover", new Map([["0:0", bits]]), s))
    await save()
    await save()
    expect((await manifest("a")).revision).toBe(1)
    expect((await manifest("b")).parts).toEqual({})
    expect((await manifest("a", true)).parts).toEqual({})
    expect((await manifest("a", false, "2")).parts).toEqual({})
    bits.fill(0)
    mark(bits, 7)
    await save()
    const data = unpack((await Parts.findOne())!.automatic)
    expect([contains(data, 3), contains(data, 7)]).toEqual([true, true])
    await mongoose.connection.transaction((s) => forget({ campaignId: id.campaignId, memberId: "a" }, s))
    expect(await Parts.countDocuments()).toBe(0)
})
it("aborta toda a escrita quando a transação falha", async () => {
    const bits = emptyMask()
    mark(bits, 1)
    await expect(
        mongoose.connection.transaction(async (s) => {
            await applyMasks({ ...id, memberId: "b" }, "reveal", new Map([["0:0", bits]]), s)
            throw Error("abortar")
        }),
    ).rejects.toThrow("abortar")
    expect((await manifest("b")).revision).toBe(0)
})
it("suspende cada camada separadamente, conserva a grade recalibrada e isola outra imagem", async () => {
    const key = { ...id, sceneId: "toggles" },
        bits = emptyMask()
    mark(bits, 1)
    const apply = (action: "discover" | "hide" | "reveal", x: number) =>
        mongoose.connection.transaction((s) => applyMasks(key, action, new Map([[`${x}:0`, bits]]), s))
    const read = async (manualFog: boolean, persistent: boolean, mapId = "m", version = 1) =>
        (
            await memoryFor(
                { campaignId: key.campaignId, sceneId: key.sceneId },
                { mapId, mapVersionId: `v${version}` },
                { ...daylight, manualFog, persistent },
                key.memberId,
                version,
                1,
            )
        ).manifest
    await apply("discover", 0)
    await apply("reveal", 256)
    const initial = await read(true, true)
    expect(initial.parts).toEqual({ "0:0": 1, "256:0": 2 })
    expect((await read(false, true)).parts).toEqual({ "0:0": 1 })
    expect((await read(true, false)).parts).toEqual({ "256:0": 2 })
    expect((await read(true, true, "other")).parts).toEqual({})
    expect((await read(true, true, "m", 7)).parts).toEqual(initial.parts)
    await apply("reveal", 0)
    await apply("hide", 0)
    const after = await read(true, true)
    expect(after.scope).not.toBe(initial.scope)
    expect(after.parts).toEqual({ "256:0": 2 })
    await apply("discover", 0)
    expect((await read(false, true)).parts).toEqual({ "0:0": 5 })
    await mongoose.connection.transaction((s) => forget({ campaignId: key.campaignId, sceneId: key.sceneId }, s))
    expect((await read(true, true)).parts).toEqual({})
})
