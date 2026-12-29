import { it, expect, vi, beforeAll, afterAll } from "vitest"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import mongoose from "mongoose"
import { applyMasks, unpack, explore } from "@/features/campaigns/server/exploration"
import { Parts, Memories } from "@/features/campaigns/models/exploration"
import { TableOps } from "@/features/campaigns/models/table-operations"
import { contains, emptyMask, mark } from "@/features/campaigns/exploration/mask"
import type { RoomScene } from "@/features/campaigns/server/realtime/vision-scene"
vi.mock("@/features/campaigns/server/maps", () => ({ snapshot: async () => ({ asset: { _id: "image", width: 256, height: 256 } }) }))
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
it("mesmo fragmento em duas transações, reinício e rejeição de uma intenção anterior", async () => {
    const scope = { campaignId: "c", sceneId: "s" },
        id = { ...scope, assetId: "image", memberId: "a" }
    const save = (n: number) =>
        mongoose.connection.transaction(async (s) => {
            const b = emptyMask()
            mark(b, n)
            await applyMasks(id, "discover", new Map([["0:0", b]]), s)
        })
    await save(0)
    await Promise.all([save(1), save(2)])
    const bits = unpack((await Parts.findOne())!.automatic)
    expect([0, 1, 2].every((n) => contains(bits, n))).toBe(true)
    await mongoose.connection.transaction((s) => applyMasks(id, "reset", new Map(), s))
    await TableOps.collection.insertOne({ ...scope, kind: "exploration", sequence: 5 })
    const scene = Object.assign(vi.fn(), {
        sequence: 6,
        stamp: "z",
        members: ["a"],
        ambient: { shared: false, manualFog: true },
    }) as unknown as RoomScene
    await expect(
        mongoose.connection.transaction((s) =>
            explore(scope, { mapId: "m", mapVersionId: "v" }, scene, s, {
                action: "reveal",
                target: "a",
                stamp: "z",
                revision: 4,
                shape: { kind: "brush", radius: 5, points: [{ x: 3, y: 3 }] },
            }),
        ),
    ).rejects.toThrow("A cena mudou")
    expect((await Memories.findOne())?.generation).toBe(1)
    expect(await Parts.countDocuments()).toBe(0)
})

it("repetir não grava, revelar só mexe na camada manual e ocultar limpa as duas", async () => {
    const id = { campaignId: "c2", sceneId: "s2", assetId: "image", memberId: "a" },
        save = (action: "discover" | "reveal" | "hide", ...points: number[]) =>
            mongoose.connection.transaction(async (s) => {
                const bits = emptyMask()
                for (const n of points) mark(bits, n)
                await applyMasks(id, action, new Map([["0:0", bits]]), s)
            }),
        memory = () => Memories.findOne({ campaignId: "c2" }).lean(),
        layers = async () => {
            const part = (await Parts.findOne({ explorationId: String((await memory())!._id) }))!
            return [part.automatic, part.manual].map((data) => [1, 2, 3].filter((n) => contains(unpack(data), n)))
        }
    await save("discover", 1, 2)
    const { revision } = (await memory())!
    await save("discover", 1, 2)
    await save("discover", 2)
    expect((await memory())!.revision).toBe(revision)
    await save("reveal", 2, 3)
    expect(await layers()).toEqual([[1, 2], [2, 3]])
    await save("hide", 2)
    expect(await layers()).toEqual([[1], [3]])
})
