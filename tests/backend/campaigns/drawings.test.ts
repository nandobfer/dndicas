import { beforeAll, beforeEach, afterAll, vi, it, expect } from "vitest"
import { NextRequest } from "next/server"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { DomainError } from "@/lib/api/route"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { Scenes } from "@/features/campaigns/models/scenes"
import { DrawingOps, Drawings } from "@/features/campaigns/models/drawings"
import { sceneDrawings } from "@/features/campaigns/server/drawing-scenes"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { drawings } from "@/features/campaigns/server/drawings"
import { tools } from "@/features/campaigns/server/tools"
import { newShape } from "@/features/campaigns/drawings/geometry"
const m = vi.hoisted(() => ({
    user: "p",
    allowed: true,
    publish: vi.fn(),
    audit: vi.fn(),
}))
vi.mock("@/lib/db", () => ({ recordAudit: m.audit, dbConnect: vi.fn() }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: m.publish }))
vi.mock("@/features/campaigns/server/table-realtime", () => ({
    authorizedUsers: async () => ["gm", "p", "q"],
}))
vi.mock("@/features/auth/server/actor", () => ({
    requirePermissionActor: async (key: string) => {
        if (!m.allowed || key !== "campaigns.play") throw new DomainError(403, "Negado")
        return { id: m.user, realUserId: m.user }
    },
}))
vi.mock("@/features/perfix/server/access", () => ({
    requireAccess: async () => ({ userId: m.user, realUserId: m.user }),
    resolveAccess: async () => ({ userId: m.user, realUserId: m.user }),
    requirePermissions: vi.fn(),
}))
const oid = () => String(new mongoose.Types.ObjectId()),
    at = { x: 12, y: 15 },
    shape = newShape("note", [at], {}, "marcador-privado")!,
    create = { action: "create", shape }
let db: MongoMemoryReplSet, id: string, sceneId: string, player: string
beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
    await Promise.all([DrawingOps, Drawings, CampaignModel, MemberModel, Scenes].map((model) => model.createIndexes()))
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await db?.stop()
}, 30000)
beforeEach(async () => {
    vi.clearAllMocks()
    m.user = "p"
    m.allowed = true
    id = oid()
    sceneId = oid()
    const scene = {
        name: "Sala",
        grid: initialGrid,
        mapId: oid(),
        mapVersionId: oid(),
    }
    await CampaignModel.create({
        _id: id,
        name: "Grupo",
        ownerId: "gm",
        table: {
            version: 1,
            activeScene: { sceneId, sceneRevision: 1, imageRevision: 1, ...scene },
        },
    })
    await Scenes.create({
        _id: sceneId,
        campaignId: id,
        createdBy: "gm",
        revision: 1,
        ...scene,
    })
    for (const userId of ["gm", "p", "q"]) {
        const member = await MemberModel.create({
            campaignId: id,
            userId,
            primaryColor: "#abcdef",
            role: userId === "gm" ? "owner" : "player",
        })
        if (userId === "p") player = String(member._id)
    }
})
function call(body?: unknown, path = body ? ["commands"] : [], operation = crypto.randomUUID(), version = 1) {
    const handler = path[0] === "gestures" || path[0] === "focus" ? tools : drawings
    return handler(
        new NextRequest("http://localhost/", {
            method: body ? "POST" : "GET",
            body: JSON.stringify(body),
            headers: {
                "X-Operation": operation,
                "If-Match": String(version),
                "X-Access-Version": "1",
            },
        }),
        { params: Promise.resolve({ id, path }) },
    )
}
it("serializa repetições, preserva autoria e nega escrita alheia", async () => {
    const op = crypto.randomUUID()
    const responses = await Promise.all([call(create, undefined, op), call(create, undefined, op)])
    expect(responses.map((r) => r.status)).toEqual([200, 200])
    expect(m.audit).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(m.publish.mock.calls)).not.toContain(shape.text)
    const [item] = (await (await call()).json()).data.items
    expect(item.author).toBe(player)
    const edit = {
        action: "edit",
        id: item.id,
        revision: 1,
        shape: { ...shape, text: "outra" },
    }
    m.user = "q"
    expect((await call(edit)).status).toBe(403)
    expect((await call({ action: "delete", id: item.id, revision: 1 })).status).toBe(403)
    expect((await call({ action: "clear", all: true, revision: 1 })).status).toBe(403)
    m.user = "gm"
    expect((await call(edit)).status).toBe(200)
    expect((await call(edit)).status).toBe(409)
    expect((await call({ action: "clear", all: true, revision: 1 })).status).toBe(409)
    expect((await Drawings.findOne({ sceneId }))?.author).toBe(player)
    expect((await call({ action: "clear", all: true, revision: 2 })).status).toBe(200)
})
it("rejeita falsificação, versão antiga, usuário sem vínculo ou permissão", async () => {
    expect((await call({ ...create, author: "gm" })).status).toBe(400)
    expect((await call(create, undefined, undefined, 2)).status).toBe(409)
    m.user = "admin"
    expect((await call()).status).toBe(404)
    m.allowed = false
    expect((await call()).status).toBe(403)
})
it("copia e remove na transação da cena e reverte em falha", async () => {
    await call(create)
    const copy = oid()
    const action = (kind: string) =>
        mongoose.connection.transaction(async (s) => {
            await sceneDrawings(id, sceneId, kind, copy, s)
            if (kind === "delete") throw Error("rollback")
        })
    await action("duplicate")
    expect(await Drawings.countDocuments({ campaignId: id })).toBe(2)
    await expect(action("delete")).rejects.toThrow("rollback")
    expect(await Drawings.countDocuments({ sceneId })).toBe(1)
    await mongoose.connection.transaction((s) => sceneDrawings(id, sceneId, "delete", copy, s))
    expect(await DrawingOps.countDocuments({ sceneId })).toBe(0)
    expect(await Drawings.countDocuments({ sceneId })).toBe(0)
})
it("só o mestre centraliza e a revogação bloqueia a entrega", async () => {
    expect((await call({ at }, ["focus"])).status).toBe(403)
    m.user = "gm"
    const { commandId } = (await (await call({ at }, ["focus"])).json()).data
    m.user = "p"
    expect((await (await call(undefined, ["focus", commandId])).json()).data.point).toEqual(at)
    const { session } = (await (await call({ session: "reserve" }, ["gestures"])).json()).data
    expect(
        (
            await call(
                {
                    session,
                    sequence: 1,
                    visual: { kind: "pointer", at, color: "#ffffff" },
                },
                ["gestures"],
            )
        ).status,
    ).toBe(400)
    await call({ session, sequence: 1, visual: { kind: "pointer", at } }, ["gestures"])
    expect(JSON.stringify(m.publish.mock.calls)).not.toContain('"x"')
    m.user = "q"
    expect((await (await call(undefined, ["gestures", player])).json()).data.visual.at).toEqual(at)
    await MemberModel.updateOne({ campaignId: id, userId: "q" }, { status: "removed" })
    expect((await call(undefined, ["gestures", player])).status).toBe(404)
    expect((await call(undefined, ["focus", commandId])).status).toBe(404)
})
it("mantém gravação em falha de entrega e recupera o canal", async () => {
    m.publish.mockRejectedValueOnce(Error("marcador-privado"))
    expect((await (await call(create)).json()).data.synced).toBe(false)
    expect((await (await call(create)).json()).data.synced).toBe(true)
    expect(await Drawings.countDocuments({ sceneId })).toBe(2)
})
