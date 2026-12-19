import { beforeAll, afterAll, beforeEach, expect, vi, it } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { NextRequest } from "next/server"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { Scenes } from "@/features/campaigns/models/scenes"
import { Npcs } from "@/features/campaigns/models/preparation"
import { TokenOps, Tokens, TokenAssets } from "@/features/campaigns/models/tokens"
import { collectOrphans } from "@/features/campaigns/server/token-assets"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { tableTokens, draftTokens } from "@/features/campaigns/server/tokens"
import { sceneTokens } from "@/features/campaigns/server/token-scenes"
import { references, type Board } from "@/features/campaigns/tokens/schema"
const m = vi.hoisted(() => ({ actor: "gm", publish: vi.fn(), audit: vi.fn(), get: vi.fn(), remove: vi.fn() }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: m.audit }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: m.publish }))
vi.mock("@/lib/storage/s3", () => ({ getFileObject: m.get, deleteFile: m.remove }))
vi.mock("@/features/auth/server/actor", () => ({ requirePermissionActor: async () => ({ id: m.actor }) }))
vi.mock("@/features/campaigns/server/table-realtime", () => ({ authorizedUsers: async () => ["gm", "p"], notifyScenes: vi.fn() }))
let db: MongoMemoryReplSet, id: string, sceneId: string, npcId: string
const point = { x: 35, y: 35 },
    position = { x: 106, y: 164 },
    pseudo = { kind: "pseudo", name: "segredo" }
const oid = () => String(new mongoose.Types.ObjectId())
beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
    await Promise.all([Tokens, TokenAssets, TokenOps, Scenes, Npcs, MemberModel, CampaignModel].map((model) => model.createIndexes()))
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await db?.stop()
}, 30000)
beforeEach(async () => {
    vi.clearAllMocks()
    m.actor = "gm"
    id = oid()
    sceneId = oid()
    npcId = oid()
    const scene = { name: "Praça", mapId: oid(), mapVersionId: oid(), grid: initialGrid }
    await CampaignModel.create({
        _id: id,
        name: "Mesa",
        ownerId: "gm",
        table: { version: 1, activeScene: { sceneId, sceneRevision: 1, imageRevision: 1, ...scene } },
    })
    await Scenes.create({ _id: sceneId, campaignId: id, createdBy: "gm", revision: 1, ...scene })
    const [, player] = await MemberModel.create(
        ["gm", "p"].map(
            (userId) => ({ campaignId: id, userId, primaryColor: "#ffffff", role: userId === "p" ? "player" : "owner" }) as const,
        ),
    )
    await Npcs.create({
        _id: npcId,
        campaignId: id,
        statBlock: { name: "Pet" },
        instanceNumber: 1,
        operation: oid(),
        sourceKind: "custom",
        createdBy: "gm",
        hpMax: 4,
        hpCurrent: 3,
        controllerMemberId: String(player._id),
        permissions: { move: true, read: false, edit: false },
        portraitKey: "secret",
        masterNotes: "privado",
    })
})
function call(
    body?: unknown,
    { draft = false, path = body ? ["commands"] : [], version = 1, operation = crypto.randomUUID() as string } = {},
) {
    const params = { id, sceneId, path }
    return (draft ? draftTokens : tableTokens)(
        new NextRequest("http://localhost/?v=1", {
            method: body ? "POST" : "GET",
            body: JSON.stringify(body),
            headers: { "X-Operation": operation, "If-Match": String(version), "X-Sequence": "1" },
        }),
        { params: Promise.resolve(params) },
    )
}
it("limpa apenas imagens sem referência na cena ou no histórico reversível", async () => {
    const keys = ["livre", "compartilhado", "historico"]
    for (const key of keys) {
        const asset = await TokenAssets.create({ campaignId: id, operation: oid(), state: "ready", ratio: 1, key, mime: "image/png" })
        await TokenAssets.updateOne({ _id: asset._id }, { updatedAt: new Date(0) }, { timestamps: false })
        if (key !== "livre") expect((await call(add({ kind: "image", assetId: String(asset._id), name: key }))).status).toBe(200)
    }
    const targets = references((await read()).items.slice(1))
    await call({ action: "delete", targets })
    expect(await collectOrphans(id, "gm")).toBe(true)
    expect(m.remove).toHaveBeenCalledExactlyOnceWith("livre")
})
async function read(draft = false): Promise<Board> {
    const r = await call(undefined, { draft })
    expect(r.status).toBe(200)
    return (await r.json()).data
}
const add = (origin: object = { kind: "npc", name: "Pet", npcId }) => ({ action: "create", origin, position: point, free: false })
it("filtra lista, gestos mistos e imagem; revalida controle de movimento sem leitura", async () => {
    expect((await call(add())).status).toBe(200)
    await call(add(pseudo))
    const targets = references((await read()).items),
        cmd = { action: "move", targets, position, free: true }
    expect((await call(cmd, { path: ["gestures"] })).status).toBe(200)
    const events = m.publish.mock.calls.filter(([channels]) => channels.includes("private-campaigns-u-p"))
    expect(JSON.stringify(events)).toContain(targets[0].id)
    expect(JSON.stringify(events)).not.toContain(targets[1].id)
    m.actor = "p"
    const b = await read()
    expect(b.items).toHaveLength(1)
    expect(b.items[0]).toMatchObject({ canMove: true, canFrame: false })
    expect(JSON.stringify(b)).not.toMatch(/masterNotes|segredo|secret|npcId|statBlock/)
    expect((await call(undefined, { draft: true })).status).toBe(403)
    expect((await call(cmd)).status).toBe(409)
    expect((await read()).items[0].position).toEqual(point)
    const move = { ...cmd, targets: targets.slice(0, 1) }
    expect((await call(move)).status).toBe(200)
    await Npcs.updateOne({ _id: npcId }, { permissions: { edit: true, read: true, move: false } })
    const current = references((await read()).items)
    expect((await call({ ...move, targets: current })).status).toBe(403)
    m.actor = "gm"
    await call({ action: "edit", targets: current, patch: { hidden: true } })
    m.actor = "p"
    expect((await call(undefined, { path: [current[0].id, "image"] })).status).toBe(404)
    expect(m.get).not.toHaveBeenCalled()
    m.actor = "admin"
    expect((await call()).status).toBe(404)
})
it("serializa a disputa, deduplica o comando e conserva campos de terceiros ao desfazer", async () => {
    const operation = crypto.randomUUID()
    for (let i = 0; i < 2; i++) expect((await call(add(), { operation })).status).toBe(200)
    expect(m.audit).toHaveBeenCalledTimes(1)
    expect((await read()).items).toHaveLength(1)
    m.actor = "p"
    const move = { action: "move", position, targets: references((await read()).items), free: true }
    expect((await Promise.all([call(move), call(move)])).map((r) => r.status).sort()).toEqual([200, 409])
    const b = await read()
    m.actor = "gm"
    expect((await call({ action: "edit", targets: references(b.items), patch: { name: "Lobo" } })).status).toBe(200)
    m.actor = "p"
    expect((await call({ action: "undo", operation: b.undo })).status).toBe(200)
    expect((await read()).items[0]).toMatchObject({ position: point, name: "Lobo" })
    expect((await call({ action: "redo", operation: b.undo })).status).toBe(200)
    expect((await read()).items[0].position).toEqual(position)
})
it("mantém preparação isolada, copia com outro id e remove somente os tokens da cena excluída", async () => {
    expect((await call(add(), { draft: true })).status).toBe(200)
    expect((await read()).items).toEqual([])
    const original = (await read(true)).items[0],
        copy = oid()
    await mongoose.connection.transaction(async (session) => {
        await sceneTokens(id, sceneId, "duplicate", copy, 8, session)
        const clone = await Tokens.findOne({ campaignId: id, sceneId: copy }).session(session)
        expect(clone?.live).toMatchObject({ npcId })
        expect(clone?.id).not.toBe(original.id)
        await sceneTokens(id, sceneId, "activate", sceneId, 9, session)
        await sceneTokens(id, copy, "delete", copy, 10, session)
    })
    expect((await read()).items[0].id).toBe(original.id)
    expect(await Tokens.countDocuments({ campaignId: id, sceneId: copy })).toBe(0)
    expect((await call(add({ kind: "npc", name: "Outro", npcId: oid() }))).status).toBe(400)
})
it("revoga a imagem quando a visibilidade muda durante a abertura do arquivo", async () => {
    await call(add())
    const { items } = await read()
    const cancel = vi.fn()
    m.get.mockImplementationOnce(async () => {
        await Tokens.updateOne({ campaignId: id, id: items[0].id }, { "live.hidden": true })
        return { body: new ReadableStream({ cancel }), contentType: "image/png" }
    })
    m.actor = "p"
    expect((await call(undefined, { path: [items[0].id, "image"] })).status).toBe(404)
    expect(cancel).toHaveBeenCalledOnce()
})
it("não aceita publicar uma posição conflitante e permite manter a versão da mesa", async () => {
    await call(add())
    const targets = references((await read()).items),
        cmd = { action: "move", targets, position, free: true }
    expect((await call(cmd, { draft: true })).status).toBe(200)
    expect((await call({ ...cmd, position: { x: 200, y: 300 } })).status).toBe(200)
    await expect(
        mongoose.connection.transaction((session) => sceneTokens(id, sceneId, "activate", sceneId, 8, session)),
    ).rejects.toMatchObject({ status: 409 })
    const b = await read(true)
    expect(b.conflicts).toEqual([targets[0].id])
    expect((await call({ action: "discard", targets: references(b.items) }, { version: b.version, draft: true })).status).toBe(200)
    expect((await read(true)).items[0].position.x).toBe(200)
})
