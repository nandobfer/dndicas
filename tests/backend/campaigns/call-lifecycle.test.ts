import { it, expect, vi, beforeAll, afterAll } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { admissions, review } from "@/features/livekit/server/recovery"
import { deployment } from "@/lib/integrations/deployment"
const remove = vi.hoisted(() => vi.fn())
vi.mock("@/features/livekit/server/config", () => ({
    config: async () => ({ ...deployment("livekit"), version: "a", prefix: "test:", rooms: { removeParticipant: remove } }),
}))
let repl: MongoMemoryReplSet
beforeAll(async () => {
    repl = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(repl.getUri())
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await repl?.stop()
})
it("recupera revogação interrompida sem remover participante de outra prévia", async () => {
    const row = {
        _id: "id",
        instance: deployment("livekit").instance,
        campaign: "c",
        user: "a",
        identity: "p",
        version: 1,
        sessionVersion: 0,
        expires: 0,
        revision: "a",
        viewAs: "none",
        nonce: "abc",
        closing: false,
    }
    await admissions().insertMany([row, { ...row, _id: "other", instance: "other" }])
    remove.mockRejectedValueOnce(Error("offline"))
    await expect(review("c")).rejects.toThrow()
    expect((await admissions().findOne({ _id: "id" }))?.closing).toBe(true)
    await review()
    await review()
    expect(remove).toHaveBeenCalledTimes(2)
    expect(remove).toHaveBeenCalledWith(expect.stringMatching(/^test:campaign:/), "p", { revokeTokenTs: expect.any(BigInt) })
    expect(await admissions().countDocuments()).toBe(1)
})
