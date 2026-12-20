import { beforeEach, beforeAll, afterAll, it, vi, expect } from "vitest"
import { NextRequest } from "next/server"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import mongoose from "mongoose"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { Versions } from "@/features/campaigns/models/battlemaps"
import { Jobs } from "@/features/campaigns/models/media"
import { Maps, MapVersions, MapAssets } from "@/features/campaigns/models/maps"
import { Scenes } from "@/features/campaigns/models/scenes"
import { Barriers } from "@/features/campaigns/models/barriers"
import { TableOps } from "@/features/campaigns/models/table-operations"
import { GET } from "@/app/api/campaigns/[id]/battlemaps/[[...path]]/route"
import { route as barriers } from "@/features/campaigns/server/barriers"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { execute } from "@/features/campaigns/server/battlemaps/jobs"
import type { Draft } from "@/features/campaigns/battlemaps/schema"
const m = vi.hoisted(() => ({
    actor: "owner",
    audit: vi.fn(),
    generate: vi.fn(),
    quota: 10,
    files: new Map<string, Buffer>(),
    publish: vi.fn(),
}))
vi.mock("@/features/auth/server/actor", () => ({ requirePermissionActor: async () => ({ id: m.actor, permissions: ["*"] }) }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: m.audit }))
vi.mock("@/features/perfix/server/access", () => ({ resolveAccess: vi.fn(), requirePermissions: vi.fn() }))
vi.mock("@/lib/storage/s3", () => ({
    uploadFile: async (key: string, b: Buffer) => m.files.set(key, b),
    getFileObject: async (key: string) => ({ body: m.files.get(key) }),
    deleteFile: vi.fn(),
}))
vi.mock("@/features/campaigns/server/table-realtime", () => ({ notifyScenes: m.publish }))
vi.mock("@/features/ai/server/battlemaps", () => ({
    loadBattlemap: async () => {
        const model = { provider: "openai", model: "vision", instructions: "sem grade" }
        return { settings: { campaign: m.quota, user: 10, plan: model, vision: model } }
    },
}))
vi.mock("@/features/ai/server/settings", () => ({
    availability: async () => ({ available: true }),
    getImageGeneratorSettings: async () => ({ settings: { provider: "openai", model: "gpt-image-1" }, availability: { available: true } }),
}))
vi.mock("@/lib/ai/stream", () => ({ generateAiText: m.generate }))
vi.mock("@/features/ai/server/image-generator", () => ({
    generateAndStoreDndImage: async ({
        privateGeneration: j,
        referenceImages: r,
    }: {
        privateGeneration: { dispatch: () => Promise<void>; save: (image: { buffer: Buffer }) => Promise<string> }
        referenceImages: { data: Buffer }[]
    }) => {
        await j.dispatch()
        return { key: await j.save({ buffer: r[0].data }) }
    },
}))
vi.mock("@/features/campaigns/server/media/generations", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/features/campaigns/server/media/generations")>()),
    schedule: vi.fn(),
}))
let db: MongoMemoryReplSet, id: string
const settings = { name: "Cripta", description: "segredo privado", style: "", columns: 8, rows: 8, unit: "m", distance: 1.5 }
beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
    await Promise.all([
        Versions.createIndexes(),
        Jobs.createIndexes(),
        Maps.createIndexes(),
        MapVersions.createIndexes(),
        MapAssets.createIndexes(),
        Scenes.createIndexes(),
        Barriers.createIndexes(),
        TableOps.createIndexes(),
    ])
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await db?.stop()
}, 30000)
beforeEach(async () => {
    m.actor = "owner"
    m.quota = 10
    vi.clearAllMocks()
    m.generate.mockImplementation(async ({ dispatch, messages }) => {
        await dispatch()
        return {
            text: JSON.stringify(
                messages
                    ? { grid: false, walls: [] }
                    : {
                          rooms: [{ x: 0, y: 0, w: 8, h: 8, name: "Salão" }],
                          openings: [{ axis: "x", x: 3, y: 0, width: 2, kind: "entry" }],
                          lights: [],
                      },
            ),
        }
    })
    id = String((await CampaignModel.create({ name: "Mesa", ownerId: "owner" }))._id)
    await MemberModel.create(
        (["owner", "player"] as const).map((userId) => ({ userId, campaignId: id, role: userId, primaryColor: "#abcdef" })),
    )
})
function request(method: string, revision: number, body: unknown, operation: string) {
    return new NextRequest("http://localhost/", {
        method,
        headers: { "X-Operation": operation, "X-Access-Version": "1", "If-Match": String(revision), "Content-Type": "application/json" },
        body: method === "GET" ? undefined : JSON.stringify(body),
    })
}
function call(path = "", body?: unknown, rev = 0, op: string = crypto.randomUUID()) {
    return GET(request(body === undefined ? "GET" : path.endsWith("/edit") ? "PATCH" : "POST", rev, body, op), {
        params: Promise.resolve({ id, path: path ? path.replace("/edit", "").split("/") : [] }),
    })
}
async function data(res: Promise<Response>): Promise<Draft> {
    const r = await res
    const json = await r.json()
    expect(r.status, JSON.stringify(json)).toBe(200)
    return json.data
}
const start = () => data(call("", settings))
async function generate(d: Draft, stage: string) {
    const row = await data(call(d.id + "/" + stage, {}, d.revision))
    await execute(await Jobs.findById(row.job).orFail())
    return data(call(d.id))
}
it("reserva a última análise uma vez e recusa revisão obsoleta", async () => {
    m.quota = 1
    const d = await start(),
        e = await start(),
        op = crypto.randomUUID()
    const send = () => call(d.id + "/plan", {}, 1, op)
    expect((await Promise.all([send(), send()])).map((r) => r.status)).toEqual([200, 200])
    expect((await call(e.id + "/plan", {}, 1)).status).toBe(429)
    expect(await Jobs.countDocuments({ campaignId: id })).toBe(1)
    expect((await call(d.id + "/approve", {}, 1)).status).toBe(409)
})
it.each([true, false])("controla a cota após falha com despacho=%s", async (sent) => {
    m.generate.mockImplementationOnce(async ({ dispatch }) => {
        if (sent) await dispatch()
        throw Error("credencial-interna")
    })
    const d = await generate(await start(), "plan")
    expect(d.error).toBeTruthy()
    expect(JSON.stringify(d)).not.toContain("credencial-interna")
    expect((await Jobs.findOne({ campaignId: id }))?.counts).toBe(sent)
    expect((await call(d.id + "/image", {}, d.revision)).status).toBe(409)
})
it("isola jogador e vínculo revogado inclusive para arquivos", async () => {
    const d = await start()
    m.actor = "player"
    for (const p of ["", d.id, d.id + "/versions/1/reference"]) expect((await call(p)).status).toBe(403)
    m.actor = "owner"
    await MemberModel.deleteMany({ campaignId: id })
    expect((await call(d.id)).status).toBe(404)
})
it("recupera trabalho interrompido sem despachar de novo", async () => {
    const d = await start(),
        working = await data(call(d.id + "/plan", {}, d.revision))
    await Jobs.updateOne({ _id: working.job }, { status: "running", dispatched: true, startedAt: new Date(Date.now() - 300000) })
    await call(d.id)
    const restored = await data(call(d.id))
    expect(restored.job).toBeUndefined()
    expect(restored.error).toContain("interrompida")
    expect(m.generate).not.toHaveBeenCalled()
    expect((await Jobs.findById(working.job))?.counts).toBe(true)
})
it("nega resultado tardio após revogação do mestre", async () => {
    const d = await start()
    m.generate.mockImplementationOnce(async ({ dispatch }) => {
        await dispatch()
        await MemberModel.deleteMany({ campaignId: id })
        return {
            text: JSON.stringify({
                rooms: [{ x: 0, y: 0, w: 8, h: 8, name: "Privada" }],
                openings: [{ axis: "x", x: 3, y: 0, width: 2, kind: "entry" }],
                lights: [],
            }),
        }
    })
    const job = await data(call(d.id + "/plan", {}, d.revision))
    await execute(await Jobs.findById(job.job).orFail())
    expect((await Jobs.findById(job.job))?.status).toBe("failed")
    expect((await Versions.findOne({ id: d.id }).sort({ revision: -1 }))?.data.current.plan).toBeUndefined()
})
it("preserva grade e versão do upload", async () => {
    const grid = { ...initialGrid, size: 60.3, x: 92, y: 45, rotation: 1 },
        asset = await MapAssets.create({ campaignId: id, operation: "u", state: "ready", width: 4096, height: 4096 }),
        map = await Maps.create({ campaignId: id, operation: "u", name: "Original", status: "active" }),
        v = await MapVersions.create({
            campaignId: id,
            operation: "u",
            mapId: String(map._id),
            assetId: String(asset._id),
            grid,
            calibrated: true,
        })
    const d = await data(call("", { mapId: String(map._id), versionId: String(v._id) }))
    expect(d.grid).toEqual(grid)
    expect(d.current.asset).toBe(String(asset._id))
})
it("gera com referência privada, revisa, salva uma vez e desfaz/refaz na preparação", async () => {
    let d = await generate(await start(), "plan")
    expect(d.error).toBeFalsy()
    const send = (cmd: string, body: unknown = {}, op?: string) => data(call(d.id + "/" + cmd, body, d.revision, op))
    d = await send("approve")
    d = await generate(d, "image")
    expect(d.error).toBeFalsy()
    expect(await Maps.countDocuments({ campaignId: id })).toBe(0)
    const file = await call(d.id + "/versions/" + d.revision + "/image")
    expect(file.status).toBe(200)
    expect(file.headers.get("Cache-Control")).toContain("no-store")
    d = await generate(d, "review")
    expect(d.error).toBeFalsy()
    expect(d.current.issues.length).toBeGreaterThan(0)
    expect((await call(d.id + "/approve", {}, d.revision)).status).toBe(400)
    d = await send("edit", { lights: [], graph: d.current.graph, resolved: d.current.issues.map((i) => i.key) })
    expect(d.current.stale).toBeFalsy()
    d = await send("approve")
    const uuid = crypto.randomUUID()
    const saved = await send("save", {}, uuid)
    expect((await send("save", {}, uuid)).mapId).toBe(saved.mapId)
    d = saved
    expect(await MapVersions.countDocuments({ campaignId: id })).toBe(1)
    const op = crypto.randomUUID()
    d = await send("apply", { name: "Cena", replace: false }, op)
    expect(d.scene).toBeTruthy()
    const sceneId = d.scene!,
        scope = { campaignId: id, sceneId }
    const row = await Barriers.findOne(scope).orFail()
    expect(row.live.walls).toHaveLength(0)
    expect(row.draft?.walls.length).toBeGreaterThan(0)
    expect((await CampaignModel.findById(id))?.table?.activeScene).toBeFalsy()
    for (const action of ["undo", "redo"]) {
        const scene = await Scenes.findById(sceneId).orFail(),
            stamp = (await Barriers.findOne(scope).orFail()).draftStamp
        const r = await barriers(request("POST", scene.revision, { stamp, action, operation: op }, crypto.randomUUID()), {
            params: Promise.resolve({ id, sceneId, path: ["commands"] }),
        })
        expect(r.status).toBe(200)
        expect((await Barriers.findOne(scope).orFail()).draft?.walls.length).toBe(action === "undo" ? 0 : d.current.graph.walls.length)
    }
    expect(JSON.stringify(m.audit.mock.calls)).not.toContain(settings.description)
    expect(m.generate.mock.calls[0][0]).toMatchObject({ endUser: "owner", consumption: { origin: "campaign-battlemap-plan" } })
}, 30000)
