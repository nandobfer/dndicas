import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { NextRequest } from "next/server"
import { POST as editTable } from "@/app/api/campaigns/[id]/table/commands/route"
import { GET as scenes } from "@/app/api/campaigns/[id]/scenes/[[...path]]/route"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { Barriers } from "@/features/campaigns/models/barriers"
import { Drawings } from "@/features/campaigns/models/drawings"
import { MapAssets, Maps, MapVersions } from "@/features/campaigns/models/maps"
import { Npcs } from "@/features/campaigns/models/preparation"
import { Scenes } from "@/features/campaigns/models/scenes"
import { Changes, TableOps } from "@/features/campaigns/models/table-operations"
import { TokenAssets, TokenOps, Tokens } from "@/features/campaigns/models/tokens"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { draftTokens, tableTokens, tokenService } from "@/features/campaigns/server/tokens"
import { references, type Board, type Token } from "@/features/campaigns/tokens/schema"
import { normal } from "@/features/campaigns/vision/schema"
import { corridor } from "./barrier-fixture"
const m = vi.hoisted(() => ({ actor: "gm", publish: vi.fn() }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: vi.fn() }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: m.publish }))
vi.mock("@/lib/storage/s3", () => ({ getFileObject: vi.fn(), deleteFile: vi.fn() }))
vi.mock("@/features/auth/server/actor", () => ({ requirePermissionActor: async () => ({ id: m.actor }) }))
vi.mock("@/features/auth/auth-options", () => ({ currentSessionVersion: async () => 1 }))
vi.mock("@/features/hocuspocus/server/controller", () => ({ controller: vi.fn() }))
vi.mock("@/features/campaigns/server/vision-assets", () => ({ tileCache: () => Object.assign(async () => ({}), { dispose() {} }) }))
vi.mock("@/features/perfix/server/access", () => ({
    requireAccess: async () => ({ userId: m.actor }),
    resolveAccess: async () => ({ userId: m.actor }),
    requirePermissions: vi.fn(),
}))
vi.mock("@/features/campaigns/server/table-realtime", () => ({ authorizedUsers: async () => ["gm", "p"], floorUsers: async () => ["gm", "p"], notifyScenes: vi.fn() }))
vi.setConfig({ testTimeout: 30000 })
let db: MongoMemoryReplSet, id: string, sceneId: string, npcId: string, responsible: string
const oid = () => String(new mongoose.Types.ObjectId())
beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
    for (const model of [Barriers, TableOps, Changes, Drawings, Tokens, TokenAssets, TokenOps, Scenes, Npcs, MemberModel, CampaignModel])
        await model.createIndexes()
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
    const entry = { campaignId: id, operation: "map", createdBy: "gm" }
    const asset = await MapAssets.create({ ...entry, width: 640, height: 480, state: "ready", storageKey: "secret", mimeType: "image/png" })
    await Maps.create({ ...entry, _id: scene.mapId, currentVersionId: scene.mapVersionId, status: "active", name: "Mapa" })
    await MapVersions.create({
        ...entry,
        _id: scene.mapVersionId,
        mapId: scene.mapId,
        version: 1,
        assetId: String(asset._id),
        grid: initialGrid,
        calibrated: true,
    })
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
    responsible = String(player._id)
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
        controllerMemberId: responsible,
        permissions: { move: true, read: false, edit: false },
    })
})
type Options = { draft?: boolean; version?: number; path?: string[]; drag?: string }
function request(body?: object, version = 1, drag = "") {
    return new NextRequest("http://localhost/?v=1", {
        method: body ? "POST" : "GET",
        body: body && JSON.stringify(body),
        headers: {
            "X-Operation": crypto.randomUUID(),
            "If-Match": String(version),
            "X-Sequence": "1",
            "X-Cancel": "0",
            "X-Gesture": drag,
            ...(body && "stamp" in body ? { "X-Access-Version": "1" } : {}),
        },
    })
}
const call = (body?: object, { draft = false, version = 1, path = body ? ["commands"] : [], drag }: Options = {}) =>
    (draft ? draftTokens : tableTokens)(request(body, version, drag), { params: Promise.resolve({ id, sceneId, path }) })
async function read(draft = false): Promise<Board> {
    const r = await call(undefined, { draft })
    expect(r.status).toBe(200)
    return (await r.json()).data
}
function edit(kind: string, cmd: object) {
    const req = request({ kind, cmd })
    req.headers.set("X-Access-Version", "1")
    return editTable(req, { params: Promise.resolve({ id }) })
}
async function ok(body: object, options?: Options) {
    const r = await call(body, options)
    expect(r.status).toBe(200)
    return (await r.json()).data
}
async function add(name: string, x: number, options?: Options) {
    const origin = name === "Pet" ? { kind: "npc", name, npcId, sight: { ...normal, member: responsible } } : { kind: "pseudo", name }
    await ok({ action: "create", origin, position: { x, y: 35 }, free: true }, options)
}
async function tokens() {
    const rows = await Tokens.find({ campaignId: id, sceneId }).lean()
    return Object.fromEntries(rows.flatMap(({ live: t }) => (t ? [[t.name, t]] : []))) as Record<string, Token>
}
const refs = (...list: Token[]) => references(list as never)
const xs = async () => Object.fromEntries(Object.entries(await tokens()).map(([name, t]) => [name, t.position.x]))
/** Pet controlado pelo jogador e um marcador do mestre, que o jogador nunca vê, no mesmo grupo. */
async function hiddenPair() {
    await add("Pet", 35)
    await add("Segredo", 75)
    const t = await tokens()
    await ok({ action: "group", targets: refs(t.Pet, t.Segredo) })
    return tokens()
}

it("agrupa, funde e desagrupa por inteiro, cada ação em uma entrada do histórico", async () => {
    for (const [name, x] of [["A", 35], ["B", 105], ["C", 175], ["D", 245]] as const) await add(name, x)
    let t = await tokens()
    expect((await call({ action: "group", targets: refs(t.A) })).status).toBe(400)
    await ok({ action: "group", targets: refs(t.A, t.B) })
    t = await tokens()
    await ok({ action: "group", targets: refs(t.C, t.D) })
    t = await tokens()
    const [first, second] = [t.A.groupId, t.C.groupId]
    expect(first).toBeTruthy()
    expect([t.B.groupId, t.D.groupId]).toEqual([first, second])
    expect(second).not.toBe(first)
    // Já formam exatamente um grupo: não há o que agrupar.
    expect((await call({ action: "group", targets: refs(t.A, t.B) })).status).toBe(400)
    await ok({ action: "group", targets: refs(t.A, t.C) })
    t = await tokens()
    const merged = new Set(Object.values(t).map((i) => i.groupId))
    expect(merged.size).toBe(1)
    expect([first, second]).not.toContain([...merged][0])
    await ok({ action: "undo", operation: (await read()).undo })
    t = await tokens()
    expect([t.A, t.B, t.C, t.D].map((i) => i.groupId)).toEqual([first, first, second, second])
    await ok({ action: "redo", operation: (await read()).redo })
    t = await tokens()
    expect(new Set(Object.values(t).map((i) => i.groupId))).toEqual(merged)
    await ok({ action: "ungroup", targets: refs(t.B) })
    t = await tokens()
    expect(Object.values(t).every((i) => !("groupId" in i))).toBe(true)
    expect((await call({ action: "ungroup", targets: refs(t.B) })).status).toBe(400)
    await ok({ action: "undo", operation: (await read()).undo })
    expect(new Set(Object.values(await tokens()).map((i) => i.groupId))).toEqual(merged)
})
it("só o mestre agrupa e desagrupa, e o jogador só vê o grupo quando vê dois membros", async () => {
    await add("Pet", 35)
    await add("Pet", 105)
    const targets = references((await read()).items)
    m.actor = "p"
    expect((await call({ action: "group", targets })).status).toBe(403)
    m.actor = "gm"
    await ok({ action: "group", targets })
    m.actor = "p"
    const { items } = await read()
    expect(items).toHaveLength(2)
    expect(items[0].groupId).toBeTruthy()
    expect(items[1].groupId).toBe(items[0].groupId)
    expect((await call({ action: "ungroup", targets: references(items) })).status).toBe(403)
    m.actor = "gm"
    await ok({ action: "edit", targets: references((await read()).items).slice(1), patch: { hidden: true } })
    m.actor = "p"
    const alone = (await read()).items
    expect(alone).toHaveLength(1)
    expect(alone[0]).not.toHaveProperty("groupId")
})
it("o jogador leva o membro oculto sem receber nada dele, com um único desfazer", async () => {
    const t = await hiddenPair()
    m.actor = "p"
    const board = await read()
    const move = { action: "move", targets: references(board.items), position: { x: 110, y: 40 }, free: false }
    const response = await edit("tokens", move)
    expect(response.status).toBe(200)
    const body = await response.text()
    expect(JSON.parse(body).data.moved.map((i: Token) => i.id)).toEqual([t.Pet.id])
    // O encaixe vale para o arrastado; o outro recebe o mesmo deslocamento.
    expect(await xs()).toEqual({ Pet: 105, Segredo: 145 })
    const after = await read()
    for (const text of [body, JSON.stringify(board), JSON.stringify(after)]) {
        expect(text).not.toContain(t.Segredo.id)
        expect(text).not.toContain(t.Pet.groupId)
    }
    await ok({ action: "undo", operation: after.undo })
    expect(await xs()).toEqual({ Pet: 35, Segredo: 75 })
    const undone = await read()
    expect(undone.undo).toBeUndefined()
    await ok({ action: "redo", operation: undone.redo })
    expect(await xs()).toEqual({ Pet: 105, Segredo: 145 })
    // O alvo continua sendo só o que o jogador vê e controla.
    expect((await call({ ...move, targets: refs((await tokens()).Segredo) })).status).toBe(409)
})
it.each(["desfazer", "refazer"])("não deixa o jogador %s um movimento depois que o mestre desagrupa", async (action) => {
    await hiddenPair()
    m.actor = "p"
    await ok({ action: "move", targets: references((await read()).items), position: { x: 105, y: 35 }, free: true })
    if (action === "refazer") await ok({ action: "undo", operation: (await read()).undo })
    const placed = await xs()
    m.actor = "gm"
    await ok({ action: "ungroup", targets: refs((await tokens()).Segredo) })
    m.actor = "p"
    const board = await read()
    const cmd = action === "desfazer" ? { action: "undo", operation: board.undo } : { action: "redo", operation: board.redo }
    expect(cmd.operation).toBeTruthy()
    const r = await call(cmd)
    expect(r.status).toBe(409)
    expect(await r.text()).not.toContain((await tokens()).Segredo.id)
    // Recusa inteira: nem o personagem do jogador nem o ex-acompanhante mudam.
    expect(await xs()).toEqual(placed)
})
it("não entrega o membro oculto na gravação ao vivo nem na prévia do caminho HTTP", async () => {
    const t = await hiddenPair()
    m.actor = "p"
    const move = { action: "move", targets: references((await read()).items), position: { x: 105, y: 35 }, free: true }
    const { ticket } = await ok(move, { path: ["gestures"], drag: "reserve" })
    expect(ticket).toBeTruthy()
    expect(JSON.stringify(m.publish.mock.calls)).not.toContain(t.Segredo.id)
    const live = await tokenService(false, { id, path: ["commands"] }, request(move), { id: "p" }, true)
    const { data } = await live.json()
    expect(data.moved).toEqual([{ id: t.Pet.id, position: move.position, revision: data.revision }])
    expect(await xs()).toEqual({ Pet: 105, Segredo: 145 })
})
it("avalia a parede só no token arrastado e corta o grupo inteiro no mesmo ponto", async () => {
    await hiddenPair()
    expect((await edit("barriers", { action: "replace", stamp: "", graph: corridor() })).status).toBe(200)
    m.actor = "p"
    let board = await read()
    const stamp = board.barriers!.stamp
    const drag = (x: number, path: object[]) =>
        edit("tokens", { action: "move", targets: references(board.items), position: { x: 35 + x, y: 35 }, free: true, stamp, path })
    // Com raio 35, o arrastado chega até x = 70; o acompanhante, em 75, já avança sobre a parede em x = 105.
    expect((await drag(30, [{ x: 30, y: 0 }])).status).toBe(200)
    expect(await xs()).toEqual({ Pet: 65, Segredo: 105 })
    expect((await call({ action: "undo", operation: (await read()).undo, stamp })).status).toBe(200)
    board = await read()
    expect((await drag(140, [{ x: 10, y: 0 }, { x: 30, y: 0 }, { x: 140, y: 0 }])).status).toBe(200)
    expect(await xs()).toEqual({ Pet: 65, Segredo: 105 })
})
it("leva o membro travado, não deixa pegá-lo e desfaz o movimento dele", async () => {
    await add("A", 35)
    await add("B", 105)
    let t = await tokens()
    await ok({ action: "group", targets: refs(t.A, t.B) })
    t = await tokens()
    await ok({ action: "edit", targets: refs(t.B), patch: { locked: true } })
    t = await tokens()
    expect((await call({ action: "move", targets: refs(t.B), position: { x: 300, y: 35 }, free: true })).status).toBe(403)
    // Um token só de cada grupo conduz, mesmo que os dois venham como alvo.
    await ok({ action: "move", targets: refs(t.A, t.B), position: { x: 135, y: 35 }, free: true })
    expect(await xs()).toEqual({ A: 135, B: 205 })
    await ok({ action: "undo", operation: (await read()).undo })
    expect(await xs()).toEqual({ A: 35, B: 105 })
})
it("aplica tamanho, ângulo e edição só ao token escolhido", async () => {
    await add("A", 35)
    await add("B", 105)
    let t = await tokens()
    await ok({ action: "group", targets: refs(t.A, t.B) })
    t = await tokens()
    await ok({ action: "edit", targets: refs(t.A), patch: { rotation: 45, size: { width: 2, height: 2 }, position: { x: 70, y: 70 } } })
    expect((await tokens()).B).toEqual(t.B)
})
it("excluir tira do grupo e dissolve quando sobra um; desfazer devolve o grupo", async () => {
    for (const [name, x] of [["A", 35], ["B", 105], ["C", 175]] as const) await add(name, x)
    let t = await tokens()
    await ok({ action: "group", targets: refs(t.A, t.B, t.C) })
    t = await tokens()
    const groupId = t.A.groupId
    await ok({ action: "delete", targets: refs(t.A) })
    t = await tokens()
    expect([t.B.groupId, t.C.groupId]).toEqual([groupId, groupId])
    await ok({ action: "delete", targets: refs(t.B) })
    expect((await tokens()).C).not.toHaveProperty("groupId")
    await ok({ action: "undo", operation: (await read()).undo })
    t = await tokens()
    expect([t.B.groupId, t.C.groupId]).toEqual([groupId, groupId])
})
it("copiar o grupo inteiro cria outro grupo; copiar parte cria tokens soltos", async () => {
    await add("A", 35)
    await add("B", 105)
    let t = await tokens()
    await ok({ action: "group", targets: refs(t.A, t.B) })
    t = await tokens()
    const copies = async (send: () => Promise<Response>) => {
        const known = new Set((await read()).items.map((i) => i.id))
        expect((await send()).status).toBe(200)
        return (await Tokens.find({ campaignId: id, sceneId }).lean()).flatMap(({ live: i }) => (i && !known.has(i.id) ? [i] : []))
    }
    const typed = (...list: Token[]) => refs(...list).map((r) => ({ ...r, type: "token" }))
    const pair = await copies(() => call({ action: "duplicate", targets: refs(t.A, t.B) }))
    const pasted = await copies(() => edit("group", { action: "paste", targets: typed(t.A, t.B), delta: { x: 300, y: 0 } }))
    for (const list of [pair, pasted]) {
        expect(list).toHaveLength(2)
        expect(list[0].groupId).toBeTruthy()
        expect(list[1].groupId).toBe(list[0].groupId)
        expect(list[0].groupId).not.toBe(t.A.groupId)
    }
    expect(pasted[0].groupId).not.toBe(pair[0].groupId)
    const [single] = await copies(() => edit("group", { action: "duplicate", targets: typed(t.A) }))
    expect(single).not.toHaveProperty("groupId")
})
it("mantém o grupo na preparação, na cópia da cena e depois de publicar", async () => {
    await add("A", 35, { draft: true })
    await add("B", 105, { draft: true, version: (await read(true)).version })
    let board = await read(true)
    await ok({ action: "group", targets: references(board.items) }, { draft: true, version: board.version })
    board = await read(true)
    const { groupId } = board.items[0]
    expect(groupId).toBeTruthy()
    await ok({ action: "move", targets: references(board.items.slice(0, 1)), position: { x: 135, y: 35 }, free: true }, { draft: true, version: board.version })
    board = await read(true)
    expect(board.items.map((t) => t.position.x)).toEqual([135, 205])
    const scene = (action: string, revision: number) =>
        scenes(
            new NextRequest("http://localhost/", {
                method: "POST",
                headers: { "X-Operation": crypto.randomUUID(), "If-Match": String(revision), "X-Table-Version": "1" },
            }),
            { params: Promise.resolve({ id, path: [sceneId, action] }) },
        )
    const copy = (await (await scene("duplicate", board.version)).json()).data.id
    const cloned = (await Tokens.find({ campaignId: id, sceneId: copy }).lean()).map((r) => (r.live ?? r.draft)?.groupId)
    expect(cloned).toHaveLength(2)
    expect(cloned[0]).toBeTruthy()
    expect(cloned[1]).toBe(cloned[0])
    expect((await scene("activate", board.version)).status).toBe(200)
    expect((await read()).items.map((t) => t.groupId)).toEqual([groupId, groupId])
})
