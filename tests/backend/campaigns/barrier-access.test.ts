import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import mongoose from "mongoose"
import { NextRequest } from "next/server"
import { DomainError } from "@/lib/api/route"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { Scenes } from "@/features/campaigns/models/scenes"
import { Barriers } from "@/features/campaigns/models/barriers"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { GET as live } from "@/app/api/campaigns/[id]/table/barriers/route"
import { GET as draft } from "@/app/api/campaigns/[id]/scenes/[sceneId]/barriers/[[...path]]/route"
import { POST as command } from "@/app/api/campaigns/[id]/table/commands/route"
import { GET as lookup } from "@/app/api/campaigns/[id]/table/operations/[operationId]/route"
import { corridor } from "./barrier-fixture"
import { recordAudit } from "@/lib/db"

const user = vi.hoisted(() => ({ id: "gm", allowed: true, publish: vi.fn() }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: vi.fn() }))
vi.mock("@/features/campaigns/server/table-realtime", () => ({ authorizedUsers: async () => ["gm", "admin"], floorUsers: async () => ["gm", "admin"] }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: user.publish }))
vi.mock("@/features/auth/server/actor", () => ({
    requirePermissionActor: async (permission: string) => {
        if (!user.allowed || permission !== "campaigns.play") throw new DomainError(403, "Sem acesso")
        return { id: user.id, realUserId: user.id, permissions: ["*"] }
    },
}))
const oid = () => String(new mongoose.Types.ObjectId())
let db: MongoMemoryReplSet, id: string, sceneId: string
beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
    await Barriers.createIndexes()
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await db?.stop()
}, 30000)
beforeEach(async () => {
    user.allowed = true
    user.id = "gm"
    user.publish.mockReset()
    id = oid()
    sceneId = oid()
    const map = { name: "Castelo", grid: initialGrid, mapId: oid(), mapVersionId: oid() }
    await CampaignModel.create({
        _id: id,
        ownerId: "gm",
        name: "Mesa",
        table: { version: 1, activeScene: { ...map, sceneId, sceneRevision: 1, imageRevision: 1 } },
    })
    await Scenes.create({ ...map, _id: sceneId, campaignId: id, createdBy: "gm", revision: 1 })
    for (const userId of ["gm", "admin"])
        await MemberModel.create({ campaignId: id, userId, role: userId === "gm" ? "owner" : "player", primaryColor: "#ffffff" })
})
const get = () => live(new NextRequest("http://localhost"), { params: Promise.resolve({ id }) })
const prep = (target = sceneId) => draft(new NextRequest("http://localhost"), { params: Promise.resolve({ id, sceneId: target }) })
const write = (cmd: object, operation = crypto.randomUUID()) =>
    command(
        new NextRequest("http://localhost", {
            method: "POST",
            headers: { "X-Operation": operation, "X-Access-Version": "1", "If-Match": "1" },
            body: JSON.stringify({ kind: "barriers", cmd }),
        }),
        { params: Promise.resolve({ id }) },
    )
it("recusa sem campaigns.play, vínculo ativo ou campanha ativa", async () => {
    user.allowed = false
    expect((await get()).status).toBe(403)
    user.allowed = true
    user.id = "outra"
    expect((await get()).status).toBe(404)
    user.id = "admin"
    await MemberModel.updateOne({ campaignId: id, userId: user.id }, { $set: { status: "removed" } })
    expect((await get()).status).toBe(404)
    user.id = "gm"
    await CampaignModel.updateOne({ _id: id }, { $set: { status: "archived" } })
    expect((await get()).status).toBe(409)
})
it("mantém a projeção e o histórico privados mesmo com curinga e UUID conhecido", async () => {
    const graph = corridor(true, true),
        secret = graph.doors[0].id,
        operation = crypto.randomUUID()
    const cmd = { action: "replace", stamp: "", graph }
    expect((await write(cmd, operation)).status).toBe(200)
    expect((await write({ ...cmd, graph: corridor() }, operation)).status).toBe(409)
    const result = () => lookup(new NextRequest("http://localhost"), { params: Promise.resolve({ id, operationId: operation }) })
    expect((await (await result()).json()).data.result.kind).toBe("barriers")
    expect(await (await prep()).text()).toContain(secret)
    expect((await prep(oid())).status).toBe(404)
    user.id = "admin"
    expect((await prep()).status).toBe(403)
    expect((await (await result()).json()).data.result).toBeNull()
    const response = await get()
    expect(response.headers.get("Cache-Control")).toBe("private, no-store")
    const data = (await response.json()).data
    expect(data).toEqual({ stamp: expect.any(String), enabled: true, doors: [] })
    expect((await write({ ...cmd, stamp: data.stamp })).status).toBe(403)
    const attempt = (door: string) =>
        write({ action: "operate", door, revision: 2, open: false, token: { id: oid(), revision: 1 }, stamp: data.stamp })
    const secretResponse = await attempt(secret),
        missingResponse = await attempt(crypto.randomUUID())
    expect(secretResponse.status).toBe(409)
    expect(await secretResponse.json()).toEqual(await missingResponse.json())
    expect(JSON.stringify(user.publish.mock.calls)).not.toContain(secret)
})
it("esconde as portas com a interação desligada e recusa o operate como porta inexistente (DND-119)", async () => {
    const graph = { ...corridor(), enabled: false },
        door = graph.doors[0].id
    expect((await write({ action: "replace", stamp: "", graph })).status).toBe(200)
    expect(vi.mocked(recordAudit).mock.calls.at(-1)![0].depois).toMatchObject({ action: "replace", acting: "mestre" })
    // Token que não existe na cena (ou não é público) não dá nome à ação.
    const locked = { ...graph, doors: [{ ...graph.doors[0], locked: true }] }
    expect((await write({ action: "replace", stamp: (await (await get()).json()).data.stamp, graph: locked, as: oid() })).status).toBe(200)
    expect(vi.mocked(recordAudit).mock.calls.at(-1)![0].depois).toMatchObject({ acting: "mestre" })
    const unlocked = { ...graph, doors: [{ ...graph.doors[0], locked: false }] }
    expect((await write({ action: "replace", stamp: (await (await get()).json()).data.stamp, graph: unlocked })).status).toBe(200)
    user.id = "admin"
    const data = (await (await get()).json()).data
    expect(data).toEqual({ stamp: expect.any(String), enabled: false, doors: [] })
    const attempt = (id: string) =>
        write({ action: "operate", door: id, revision: 0, open: true, token: { id: oid(), revision: 1 }, stamp: data.stamp })
    const hidden = await attempt(door),
        missing = await attempt(crypto.randomUUID())
    expect(hidden.status).toBe(409)
    expect(await hidden.json()).toEqual(await missing.json())
    expect((await Barriers.findOne({ campaignId: id }))!.live.doors[0].open).toBe(false)
    expect(JSON.stringify(user.publish.mock.calls)).not.toContain(door)
})
it("sinaliza a preparação privada pendente só ao mestre na mesa (DND-117)", async () => {
    const graph = corridor(true, true)
    await Barriers.create({ campaignId: id, sceneId, stamp: "", live: { ...graph, walls: [], doors: [], vertices: [] }, base: graph, draft: graph, draftStamp: "d" })
    const owner = (await (await get()).json()).data
    expect(owner).toMatchObject({ pending: true, stamp: "" })
    expect(owner.graph.walls).toHaveLength(0)
    user.id = "admin"
    const text = await (await get()).text()
    expect(text).not.toContain("pending")
    expect(text).not.toContain("battlemap")
    expect(text).not.toContain(graph.doors[0].id)
    expect(JSON.parse(text).data.graph).toBeUndefined()
})
