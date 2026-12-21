import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import mongoose from "mongoose"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { Versions } from "@/features/campaigns/models/battlemaps"
import { Jobs } from "@/features/campaigns/models/media"
import { Maps, MapVersions, MapAssets } from "@/features/campaigns/models/maps"
import { Scenes } from "@/features/campaigns/models/scenes"
import { Barriers } from "@/features/campaigns/models/barriers"
import { Changes, TableOps } from "@/features/campaigns/models/table-operations"
import { Npcs } from "@/features/campaigns/models/preparation"
import { TokenOps, Tokens, TokenAssets } from "@/features/campaigns/models/tokens"
import { GET as battlemaps } from "@/app/api/campaigns/[id]/battlemaps/[[...path]]/route"
import { GET as scenes } from "@/app/api/campaigns/[id]/scenes/[[...path]]/route"
import { POST as editTable } from "@/app/api/campaigns/[id]/table/commands/route"
import { tableTokens } from "@/features/campaigns/server/tokens"
import { execute } from "@/features/campaigns/server/battlemaps/jobs"
import { portals } from "@/features/campaigns/battlemaps/reconciliation"
import { MOVE_BLOCKED } from "@/features/campaigns/barriers/blocked"
import { normal } from "@/features/campaigns/vision/schema"
import { roomScene } from "@/features/campaigns/server/realtime/vision-scene"
import { references, type Board } from "@/features/campaigns/tokens/schema"
import type { Draft } from "@/features/campaigns/battlemaps/schema"

// DND-117: do battlemap salvo at\u00e9 o jogador na mesa ativa, pelos dois caminhos (biblioteca de cenas e Aplicar \u00e0 cena).
const m = vi.hoisted(() => ({ actor: "gm", files: new Map<string, Buffer>(), generate: vi.fn(), image: vi.fn() }))
vi.mock("@/features/auth/server/actor", () => ({
    requirePermissionActor: async () => ({ id: m.actor, realUserId: m.actor, permissions: ["*"] }),
}))
vi.mock("@/features/auth/auth-options", () => ({ currentSessionVersion: async () => 1 }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: vi.fn() }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: vi.fn() }))
vi.mock("@/features/hocuspocus/server/controller", () => ({ controller: vi.fn() }))
vi.mock("@/features/campaigns/server/vision-assets", () => ({ tileCache: () => async () => ({}) }))
vi.mock("@/features/perfix/server/access", () => ({
    requireAccess: async () => ({ userId: m.actor }),
    resolveAccess: async (userId: string) => ({ userId, allowed: true }),
    requirePermissions: vi.fn(),
}))
vi.mock("@/features/campaigns/server/table-realtime", () => ({ authorizedUsers: async () => ["gm", "p"], notifyScenes: vi.fn() }))
vi.mock("@/lib/storage/s3", () => ({
    uploadFile: async (key: string, b: Buffer) => m.files.set(key, b),
    getFileObject: async (key: string) => ({ body: m.files.get(key) }),
    deleteFile: vi.fn(),
}))
vi.mock("@/features/ai/server/battlemaps", () => ({
    loadBattlemap: async () => {
        const model = { enabled: true, provider: "openai", model: "vision", instructions: "sem grade" }
        return { settings: { campaign: 0, user: 0, plan: model, vision: model } }
    },
}))
vi.mock("@/features/ai/server/settings", () => ({
    availability: async (s: { enabled: boolean }) => ({ available: s.enabled }),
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

let db: MongoMemoryReplSet, id: string, npcId: string, responsible: string
beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
    await Promise.all(
        [Versions, Jobs, Maps, MapVersions, MapAssets, Scenes, Barriers, TableOps, Changes, Tokens, TokenOps, TokenAssets, Npcs].map((x) =>
            x.createIndexes(),
        ),
    )
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await db?.stop()
}, 30000)
beforeEach(async () => {
    m.actor = "gm"
    m.generate.mockReset().mockImplementation(async ({ dispatch, messages }) => {
        await dispatch()
        return {
            text: JSON.stringify(
                messages
                    ? { grid: false, walls: [] }
                    : {
                          rooms: [
                              { x: 0, y: 0, w: 4, h: 8, name: "Sala A" },
                              { x: 4, y: 0, w: 4, h: 8, name: "Sala B" },
                          ],
                          openings: [
                              { axis: "y", x: 4, y: 3, width: 2, kind: "door" },
                              { axis: "x", x: 1, y: 0, width: 2, kind: "entry" },
                          ],
                          lights: [],
                      },
            ),
        }
    })
    id = String((await CampaignModel.create({ name: "Mesa", ownerId: "gm" }))._id)
    const [, player] = await MemberModel.create(
        (["gm", "p"] as const).map((userId) => ({ userId, campaignId: id, role: userId === "gm" ? ("owner" as const) : ("player" as const), primaryColor: "#abcdef" })),
    )
    responsible = String(player._id)
    npcId = String(new mongoose.Types.ObjectId())
    await Npcs.create({
        _id: npcId,
        campaignId: id,
        statBlock: { name: "Pet" },
        instanceNumber: 1,
        operation: String(new mongoose.Types.ObjectId()),
        sourceKind: "custom",
        createdBy: "gm",
        hpMax: 4,
        hpCurrent: 4,
        controllerMemberId: responsible,
        permissions: { move: true, read: false, edit: false },
    })
})

function battlemap(path: string, body?: unknown, revision = 0) {
    return battlemaps(
        new NextRequest("http://localhost/", {
            method: body === undefined ? "GET" : path.endsWith("/edit") ? "PATCH" : "POST",
            headers: { "X-Operation": crypto.randomUUID(), "X-Access-Version": "1", "If-Match": String(revision), "Content-Type": "application/json" },
            body: body === undefined ? undefined : JSON.stringify(body),
        }),
        { params: Promise.resolve({ id, path: path ? path.replace("/edit", "").split("/") : [] }) },
    )
}
async function data(res: Promise<Response>): Promise<Draft> {
    const r = await res
    const json = await r.json()
    expect(r.status, JSON.stringify(json)).toBe(200)
    return json.data
}
const update = (d: Draft, cmd: string, input: unknown = {}) => data(battlemap(`${d.id}/${cmd}`, input, d.revision))
async function stage(d: Draft, name: string) {
    const row = await data(battlemap(`${d.id}/${name}`, {}, d.revision))
    await execute(await Jobs.findById(row.job).orFail())
    return data(battlemap(d.id))
}
async function savedMap() {
    const settings = { name: "Duas salas", description: "Duas salas ligadas por uma porta", style: "", columns: 8, rows: 8, unit: "m", distance: 1.5 }
    let d = await stage(await data(battlemap("", settings)), "plan")
    d = await stage(await update(d, "approve"), "image")
    d = await stage(d, "review")
    d = await update(d, "edit", { graph: d.current.graph, lights: [], resolved: d.current.issues.map((i) => i.key) })
    return update(await update(d, "approve"), "save")
}
function sceneCall(method: string, path: string[], revision: number, body?: unknown, version = 0) {
    return scenes(
        new NextRequest("http://localhost/", {
            method,
            headers: { "X-Operation": crypto.randomUUID(), "If-Match": String(revision), "X-Table-Version": String(version) },
            body: body === undefined ? undefined : JSON.stringify(body),
        }),
        { params: Promise.resolve({ id, path }) },
    )
}
const tableVersion = async () => (await CampaignModel.findById(id).orFail()).table?.version ?? 0
async function tokens(sceneId: string, body?: unknown) {
    return tableTokens(
        new NextRequest("http://localhost/?v=1", {
            method: body ? "POST" : "GET",
            body: body ? JSON.stringify(body) : undefined,
            headers: {
                "X-Operation": crypto.randomUUID(),
                "If-Match": String(await tableVersion()),
                "X-Sequence": "1",
                "X-Access-Version": "1",
                "X-Cancel": "0",
                "X-Gesture": "",
                "X-Reservation": "",
            },
        }),
        { params: Promise.resolve({ id, sceneId, path: body ? ["commands"] : [] }) },
    )
}
async function operate(cmd: object) {
    return editTable(
        new NextRequest("http://localhost/", {
            method: "POST",
            headers: { "If-Match": String(await tableVersion()), "X-Access-Version": "1", "X-Operation": crypto.randomUUID() },
            body: JSON.stringify({ kind: "barriers", cmd }),
        }),
        { params: Promise.resolve({ id }) },
    )
}
/** Jogador comum: a porta aprovada barra o token fechada e deixa passar aberta, com a proje\u00e7\u00e3o sem grafo privado. */
async function playerCrosses(sceneId: string, d: Draft) {
    const door = portals(d.current.graph).find((o) => Math.abs(o.a.x - o.b.x) < 1)!
    const x = door.a.x,
        y = (door.a.y + door.b.y) / 2
    m.actor = "gm"
    const origin = { kind: "npc", name: "Pet", npcId, sight: { ...normal, member: responsible } }
    expect((await tokens(sceneId, { action: "create", origin, position: { x: x - 70, y }, free: true })).status).toBe(200)
    m.actor = "p"
    const board: Board = (await (await tokens(sceneId)).json()).data
    const view = board.barriers!
    expect(view).not.toHaveProperty("graph")
    expect(view).not.toHaveProperty("pending")
    expect(view).not.toHaveProperty("battlemap")
    expect(view.stamp).not.toBe("")
    expect(view.doors).toHaveLength(1)
    const targets = references(board.items)
    const move = { action: "move", targets, position: { x: x + 70, y }, free: true, stamp: view.stamp }
    // Quadro da sala conectada: a cena vem da mesa ativa (como em `table-commands`), não do id passado ao teste.
    const room = async () => {
        const active = (await CampaignModel.findById(id).orFail()).table!.activeScene!
        expect(active.sceneId).toBe(sceneId)
        const session = await mongoose.startSession()
        try {
            const scene = await roomScene({ campaignId: id, sceneId: active.sceneId }, active.grid!, 0, 0, 0, session)
            return scene(responsible, false)
        } finally {
            await session.endSession()
        }
    }
    const closed = await room()
    expect(closed.board.barriers).not.toHaveProperty("graph")
    expect(closed.board.barriers).not.toHaveProperty("pending")
    expect(closed.board.barriers!.stamp).toBe(view.stamp)
    expect(closed.board.barriers!.doors).toHaveLength(1)
    expect(closed.board.barriers!.doors[0].open).toBe(false)
    expect(closed.perspective.sees({ x: x - 140, y })).toBe(true)
    expect(closed.perspective.sees({ x: x + 140, y })).toBe(false)
    const blocked = await tokens(sceneId, move)
    expect(blocked.status).toBe(409)
    expect((await blocked.json()).code).toBe(MOVE_BLOCKED)
    const open = { action: "operate", token: targets[0], door: view.doors[0].id, revision: view.doors[0].revision, stamp: view.stamp, open: true }
    // A porta aprovada chega fechada e só o mestre libera a operação pelos jogadores ("Permitir que jogadores abram…").
    expect((await operate(open)).status).toBe(409)
    m.actor = "gm"
    const master = ((await (await tokens(sceneId)).json()).data as Board).barriers!
    const allow = { action: "replace", stamp: master.stamp, graph: { ...master.graph!, enabled: true } }
    expect((await operate(allow)).status).toBe(200)
    m.actor = "p"
    const allowed = ((await (await tokens(sceneId)).json()).data as Board).barriers!
    const opened = await operate({ ...open, stamp: allowed.stamp, revision: allowed.doors[0].revision })
    expect(opened.status, await opened.clone().text()).toBe(200)
    const opened2 = await room()
    expect(opened2.board.barriers!.doors[0].open).toBe(true)
    expect(opened2.perspective.sees({ x: x + 140, y })).toBe(true)
    const after: Board = (await (await tokens(sceneId)).json()).data
    const moved = await tokens(sceneId, { ...move, targets: references(after.items), stamp: after.barriers!.stamp })
    expect(moved.status).toBe(200)
    const final: Board = (await (await tokens(sceneId)).json()).data
    expect(final.items[0].position.x).toBeCloseTo(x + 70)
}

it("biblioteca de cenas: a ativa\u00e7\u00e3o publica as paredes do battlemap e o jogador colide e passa pela porta", async () => {
    const d = await savedMap()
    const created = await sceneCall("POST", [], 0, { name: "Biblioteca", mapId: d.mapId, mapVersionId: d.versionId })
    expect(created.status).toBe(201)
    const { id: sceneId, revision } = (await created.json()).data
    expect((await sceneCall("POST", [sceneId, "activate"], revision, undefined, await tableVersion())).status).toBe(200)
    await playerCrosses(sceneId, d)
}, 60000)

it("Aplicar \u00e0 cena: a ativa\u00e7\u00e3o publica as paredes e o jogador colide e passa pela porta", async () => {
    const d = await savedMap()
    const applied = await update(d, "apply", { name: "Aplicada", replace: false })
    const sceneId = applied.scene!
    expect((await sceneCall("POST", [sceneId, "activate"], applied.sceneRevision!, undefined, await tableVersion())).status).toBe(200)
    await playerCrosses(sceneId, d)
}, 60000)
