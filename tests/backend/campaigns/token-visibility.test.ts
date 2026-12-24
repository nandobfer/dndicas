import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { NextRequest } from "next/server"
import { POST as editTable } from "@/app/api/campaigns/[id]/table/commands/route"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { Barriers } from "@/features/campaigns/models/barriers"
import { Drawings } from "@/features/campaigns/models/drawings"
import { MapAssets, Maps, MapVersions } from "@/features/campaigns/models/maps"
import { Npcs } from "@/features/campaigns/models/preparation"
import { Scenes } from "@/features/campaigns/models/scenes"
import { Changes, TableOps } from "@/features/campaigns/models/table-operations"
import { TokenAssets, TokenOps, Tokens } from "@/features/campaigns/models/tokens"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { draftTokens, tableTokens } from "@/features/campaigns/server/tokens"
import { references, type Board, type Token } from "@/features/campaigns/tokens/schema"
import { normal } from "@/features/campaigns/vision/schema"
import { logger } from "@/lib/logger"
import { corridor } from "./barrier-fixture"
import { offTable } from "./legacy-draft"
const m = vi.hoisted(() => ({ actor: "gm", publish: vi.fn() }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: vi.fn() }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: m.publish }))
vi.mock("@/lib/storage/s3", () => ({ getFileObject: vi.fn(), deleteFile: vi.fn() }))
vi.mock("@/features/auth/server/actor", () => ({ requirePermissionActor: async () => ({ id: m.actor }) }))
vi.mock("@/features/auth/auth-options", () => ({ currentSessionVersion: async () => 1 }))
vi.mock("@/features/hocuspocus/server/controller", () => ({ controller: vi.fn() }))
vi.mock("@/features/perfix/server/access", () => ({
    requireAccess: async () => ({ userId: m.actor }),
    resolveAccess: async () => ({ userId: m.actor }),
    requirePermissions: vi.fn(),
}))
vi.mock("@/features/campaigns/server/table-realtime", () => ({ authorizedUsers: async () => ["gm", "p"], floorUsers: async () => ["gm", "p"], notifyScenes: vi.fn() }))
let db: MongoMemoryReplSet, id: string, sceneId: string, responsible: string, npcs: Record<string, string>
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
})
beforeEach(async () => {
    vi.restoreAllMocks()
    m.publish.mockReset()
    m.actor = "gm"
    id = oid()
    sceneId = oid()
    npcs = {}
    const scene = { name: "Praça", mapId: oid(), mapVersionId: oid(), grid: initialGrid }
    const entry = { campaignId: id, operation: "map", createdBy: "gm" }
    const asset = await MapAssets.create({ ...entry, width: 640, height: 480, state: "ready", storageKey: "secret", mimeType: "image/png" })
    await Maps.create({ ...entry, _id: scene.mapId, currentVersionId: scene.mapVersionId, status: "active", name: "Mapa" })
    await MapVersions.create({ ...entry, _id: scene.mapVersionId, mapId: scene.mapId, version: 1, assetId: String(asset._id), grid: initialGrid, calibrated: true })
    await CampaignModel.create({
        _id: id,
        name: "Mesa",
        ownerId: "gm",
        table: { version: 1, activeScene: { sceneId, sceneRevision: 1, imageRevision: 1, ...scene } },
    })
    await Scenes.create({ _id: sceneId, campaignId: id, createdBy: "gm", revision: 1, ...scene })
    const [, player] = await MemberModel.create(
        ["gm", "p"].map((userId) => ({ campaignId: id, userId, primaryColor: "#ffffff", role: userId === "p" ? "player" : "owner" }) as const),
    )
    responsible = String(player._id)
})
type Options = { draft?: boolean; version?: number; path?: string[]; drag?: string; operation?: string }
function request(body?: object, { version = 1, drag = "", operation = crypto.randomUUID() }: Options = {}) {
    return new NextRequest("http://localhost/?v=1", {
        method: body ? "POST" : "GET",
        body: body && JSON.stringify(body),
        headers: {
            "X-Operation": operation,
            "If-Match": String(version),
            "X-Sequence": "1",
            "X-Cancel": "0",
            "X-Gesture": drag,
            "X-Access-Version": "1",
        },
    })
}
const call = (body?: object, options: Options = {}) =>
    (options.draft ? draftTokens : tableTokens)(request(body, options), {
        params: Promise.resolve({ id, sceneId, path: options.path ?? (body ? ["commands"] : []) }),
    })
const table = (kind: string, cmd: object, options?: Options) => editTable(request({ kind, cmd }, options), { params: Promise.resolve({ id }) })
async function read(draft = false): Promise<Board> {
    const r = await call(undefined, { draft })
    expect(r.status).toBe(200)
    return (await r.json()).data
}
async function ok(body: object, options?: Options) {
    const r = await call(body, options)
    expect(r.status, await r.clone().text()).toBe(200)
    return (await r.json()).data
}
/** Criatura com NPC próprio. `Pet` é do jogador e enxerga por ele. */
async function add(name: string, x: number, options?: Options) {
    const mine = name === "Pet"
    npcs[name] = oid()
    await Npcs.create({
        _id: npcs[name],
        campaignId: id,
        statBlock: { name },
        instanceNumber: 1,
        operation: oid(),
        sourceKind: "custom",
        createdBy: "gm",
        hpMax: 4,
        hpCurrent: 3,
        ...(mine ? { controllerMemberId: responsible } : {}),
        permissions: { move: mine, read: false, edit: false },
    })
    const origin = { kind: "npc", name, npcId: npcs[name], ...(mine ? { sight: { ...normal, member: responsible } } : {}) }
    await ok({ action: "create", origin, position: { x, y: 35 }, free: true }, options)
}
const light = (x: number) => ok({ action: "create", origin: { kind: "pseudo", name: "Luz" }, position: { x, y: 35 }, free: true })
async function tokens(field: "live" | "draft" = "live") {
    const rows = await Tokens.find({ campaignId: id, sceneId }).lean()
    return Object.fromEntries(rows.flatMap((row) => (row[field] ? [[row[field].name, row[field]]] : []))) as Record<string, Token>
}
type Target = Pick<Token, "id" | "revision">
const refs = (...list: Target[]) => list.map(({ id, revision }) => ({ id, revision }))
const show = (scope: string, hidden: boolean, ...list: Target[]) => ({ action: "visibility", scope, hidden, targets: refs(...list) })
/** `opener`: quem abriu o menu. `members`: o grupo inteiro que o menu mostrava, com os que ficam de fora. */
const showGroup = (value: boolean, opener: Target, members: Target[], ...list: Target[]) => ({
    ...show("group", value, ...list),
    group: { from: refs(opener)[0], members: members.map((t) => t.id) },
})
const hidden = async (field?: "live" | "draft") => Object.fromEntries(Object.entries(await tokens(field)).map(([name, t]) => [name, t.hidden]))
const seen = async () => {
    m.actor = "p"
    const names = (await read()).items.map((t) => t.name).sort()
    m.actor = "gm"
    return names
}
async function hide(...names: string[]) {
    const t = await tokens()
    await ok({ action: "edit", targets: refs(...names.map((name) => t[name])), patch: { hidden: true } })
}

it("mostra e oculta a seleção mista numa operação só, e desfazer devolve cada token ao próprio estado", async () => {
    for (const [name, x] of [["A", 35], ["B", 105], ["C", 175], ["D", 245]] as const) await add(name, x)
    await hide("A", "B")
    let t = await tokens()
    const untouched = t.D
    await ok(show("selection", false, t.A, t.B, t.C))
    expect(await hidden()).toEqual({ A: false, B: false, C: false, D: false })
    // Quem já estava visível não muda de revisão.
    expect((await tokens()).C).toEqual(t.C)
    await ok({ action: "undo", operation: (await read()).undo })
    expect(await hidden()).toEqual({ A: true, B: true, C: false, D: false })
    await ok({ action: "redo", operation: (await read()).redo })
    expect(await hidden()).toEqual({ A: false, B: false, C: false, D: false })
    await hide("A")
    t = await tokens()
    await ok(show("selection", true, t.A, t.B, t.C))
    expect(await hidden()).toEqual({ A: true, B: true, C: true, D: false })
    await ok({ action: "undo", operation: (await read()).undo })
    expect(await hidden()).toEqual({ A: true, B: false, C: false, D: false })
    expect((await tokens()).D).toEqual(untouched)
})
it("revela um membro ou o grupo inteiro, e a luz do grupo continua privada", async () => {
    await add("Pet", 315)
    await add("A", 35)
    await add("B", 105)
    await light(175)
    let t = await tokens()
    await ok({ action: "group", targets: refs(t.A, t.B, t.Luz) })
    await hide("A", "B")
    t = await tokens()
    await ok(show("single", false, t.A))
    expect(await hidden()).toEqual({ Pet: false, A: false, B: true, Luz: true })
    expect(await seen()).toEqual(["A", "Pet"])
    t = await tokens()
    await ok(showGroup(false, t.A, [t.A, t.B, t.Luz], t.A, t.B))
    expect(await hidden()).toEqual({ Pet: false, A: false, B: false, Luz: true })
    expect(await seen()).toEqual(["A", "B", "Pet"])
    expect((await tokens()).Luz).toEqual(t.Luz)
    // A seleção nunca se expande para o grupo.
    t = await tokens()
    await ok(show("selection", true, t.B))
    expect(await hidden()).toEqual({ Pet: false, A: false, B: true, Luz: true })
})
it.each(["desagrupar", "membro novo", "membro que sai da camada Mestre"])("recusa a ação de grupo antiga depois de %s, sem aplicar nada", async (change) => {
    for (const [name, x] of [["A", 35], ["B", 105], ["C", 175]] as const) await add(name, x)
    let t = await tokens()
    const master = change.includes("Mestre")
    await ok({ action: "group", targets: refs(...(master ? [t.A, t.B, t.C] : [t.A, t.B])) })
    if (master) await ok({ action: "edit", targets: refs((await tokens()).C), patch: { layer: "master" } })
    t = await tokens()
    const members = master ? [t.A, t.B, t.C] : [t.A, t.B]
    const old = showGroup(true, t.A, members, t.A, t.B)
    if (change === "desagrupar") await ok({ action: "ungroup", targets: refs(t.A) })
    else if (master) await ok({ action: "edit", targets: refs(t.C), patch: { layer: "creatures" } })
    else await ok({ action: "group", targets: refs(t.A, t.C) })
    expect((await call(old)).status).toBe(409)
    expect(await hidden()).toEqual({ A: false, B: false, C: false })
    // Com as revisões de agora, a composição errada também é recusada.
    t = await tokens()
    expect((await call(showGroup(true, t.A, members, t.A, t.B))).status).toBe(409)
    expect(await hidden()).toEqual({ A: false, B: false, C: false })
})
it("recusa a ação de grupo quando a luz privada que abriu o menu foi excluída, com as revisões dos NPCs intactas", async () => {
    await add("A", 35)
    await add("B", 105)
    await light(175)
    let t = await tokens()
    await ok({ action: "group", targets: refs(t.A, t.B, t.Luz) })
    await hide("A", "B")
    t = await tokens()
    const all = [t.A, t.B, t.Luz],
        byLight = showGroup(false, t.Luz, all, t.A, t.B),
        byNpc = showGroup(false, t.A, all, t.A, t.B)
    await ok({ action: "delete", targets: refs(t.Luz) })
    const now = await tokens()
    expect([now.A, now.B]).toEqual([t.A, t.B])
    // Pela luz, quem abriu o menu não existe mais; por um NPC, a composição já é outra.
    for (const old of [byLight, byNpc]) expect((await call(old)).status).toBe(409)
    expect(await hidden()).toEqual({ A: true, B: true })
    await ok(showGroup(false, now.A, [now.A, now.B], now.A, now.B))
    expect(await hidden()).toEqual({ A: false, B: false })
})
it("abre o grupo por um membro privado e exige a referência só no escopo de grupo", async () => {
    await add("A", 35)
    await add("B", 105)
    await light(175)
    let t = await tokens()
    await ok({ action: "group", targets: refs(t.A, t.B, t.Luz) })
    t = await tokens()
    const all = [t.A, t.B, t.Luz]
    expect((await call(show("group", true, t.A, t.B))).status).toBe(400)
    expect((await call({ ...showGroup(true, t.A, all, t.A), scope: "single" })).status).toBe(400)
    // Omitir um membro elegível nos alvos não passa.
    expect((await call(showGroup(true, t.Luz, all, t.A))).status).toBe(409)
    await ok(showGroup(true, t.Luz, all, t.A, t.B))
    expect(await hidden()).toEqual({ A: true, B: true, Luz: true })
})
it("uma revisão antiga cancela a seleção inteira", async () => {
    await add("A", 35)
    await add("B", 105)
    const t = await tokens()
    await ok({ action: "edit", targets: refs(t.B), patch: { locked: true } })
    expect((await call(show("selection", true, t.A, t.B))).status).toBe(409)
    expect(await hidden()).toEqual({ A: false, B: false })
})
it("recusa jogador, marcador privado, camada Mestre, token sem vínculo e escopo inválido", async () => {
    await add("Pet", 35)
    await add("Mestre", 105)
    await add("Órfão", 175)
    await light(245)
    let t = await tokens()
    await ok({ action: "edit", targets: refs(t.Mestre), patch: { layer: "master" } })
    await Npcs.deleteOne({ _id: npcs["Órfão"] })
    t = await tokens()
    const before = await hidden()
    for (const name of ["Mestre", "Órfão", "Luz"]) {
        expect((await call(show("single", false, t[name]))).status, name).toBe(400)
        expect((await call(show("selection", true, t.Pet, t[name]))).status, name).toBe(400)
    }
    expect((await call(show("single", true, t.Pet, t.Mestre))).status).toBe(400)
    expect((await call({ ...show("single", true, t.Pet), scope: "todos" })).status).toBe(400)
    m.actor = "p"
    for (const value of [true, false]) {
        expect((await call(show("single", value, t.Pet))).status).toBe(403)
        expect((await table("tokens", show("single", value, t.Pet))).status).toBe(403)
    }
    expect(await hidden()).toEqual(before)
})
it("um rascunho guardado e a mesa não mudam a visibilidade um do outro", async () => {
    await add("Pet", 35)
    const draft = (value: boolean) =>
        offTable(id, async () => {
            const board = await read(true)
            await ok(show("single", value, board.items[0]), { draft: true, version: board.version })
        })
    await draft(true)
    expect(await hidden("draft")).toEqual({ Pet: true })
    expect(await hidden()).toEqual({ Pet: false })
    expect(await seen()).toEqual(["Pet"])
    await draft(false)
    await ok(show("single", true, (await tokens()).Pet))
    expect(await hidden()).toEqual({ Pet: true })
    expect(await hidden("draft")).toEqual({ Pet: false })
})
it("mostrar respeita a visão do jogador e não dá controle nem acesso à ficha", async () => {
    await add("Pet", 35)
    await add("Perto", 70)
    await add("Atrás", 245)
    await hide("Perto", "Atrás")
    expect((await table("barriers", { action: "replace", stamp: "", graph: corridor() })).status).toBe(200)
    expect(await seen()).toEqual(["Pet"])
    const t = await tokens()
    await ok(show("selection", false, t.Perto, t["Atrás"]))
    expect(await hidden()).toMatchObject({ Perto: false, Atrás: false })
    m.actor = "p"
    const board = await read()
    expect(board.items.map((i) => i.name).sort()).toEqual(["Perto", "Pet"])
    expect(board.items.find((i) => i.name === "Perto")).toMatchObject({ canMove: false, canFrame: false })
    expect(JSON.stringify(board)).not.toMatch(/npcId|statBlock|masterNotes/)
    expect(JSON.stringify(board)).not.toContain(t["Atrás"].id)
})
it("ocultar durante o arraste do jogador encerra o gesto e não deixa rastro do token", async () => {
    await add("Pet", 35)
    await add("Segredo", 105)
    let t = await tokens()
    await ok({ action: "group", targets: refs(t.Pet, t.Segredo) })
    m.actor = "p"
    const pet = (await read()).items.filter((i) => i.name === "Pet"),
        move = { action: "move", targets: references(pet), position: { x: 140, y: 35 }, free: true }
    const { ticket } = await ok(move, { path: ["gestures"], drag: "reserve" })
    expect(ticket).toBeTruthy()
    m.actor = "gm"
    t = await tokens()
    await ok(showGroup(true, t.Pet, [t.Pet, t.Segredo], t.Pet, t.Segredo))
    m.actor = "p"
    expect((await call(move, { path: ["gestures"], drag: ticket })).status).not.toBe(200)
    expect((await call(move)).status).toBe(409)
    const board = JSON.stringify(await read())
    for (const secret of [t.Pet.id, t.Segredo.id, t.Pet.groupId!]) expect(board).not.toContain(secret)
    expect((await call(undefined, { path: [t.Pet.id, "image"] })).status).toBe(404)
    // Só um membro volta: o jogador não descobre que há um grupo.
    m.actor = "gm"
    t = await tokens()
    await ok(show("single", false, t.Pet))
    m.actor = "p"
    const [alone, ...rest] = (await read()).items
    expect([alone.name, rest.length]).toEqual(["Pet", 0])
    expect(alone).not.toHaveProperty("groupId")
    expect((await tokens()).Pet.position.x).toBe(35)
})
it("registra cada tentativa uma vez, sem dados da mesa, na mesa e na preparação", async () => {
    await add("Goblin espião", 35)
    const info = vi.spyOn(logger, "info")
    const rows = () => info.mock.calls.map(([row]) => row as unknown as Record<string, unknown>).filter((row) => row?.operation === "tokens/visibilidade")
    const t = (await tokens())["Goblin espião"],
        cmd = show("single", true, t),
        operation = crypto.randomUUID()
    expect((await table("tokens", cmd, { operation })).status).toBe(200)
    expect((await table("tokens", cmd, { operation })).status).toBe(200)
    expect(rows()).toEqual([
        {
            module: "campaign-tokens",
            operation: "tokens/visibilidade",
            scope: "single",
            result: "success",
            ms: expect.any(Number),
            environment: expect.any(String),
            version: expect.any(String),
        },
    ])
    expect((await call(cmd)).status).toBe(409)
    const now = (await tokens())["Goblin espião"]
    m.actor = "p"
    expect((await call(show("selection", false, now))).status).not.toBe(200)
    m.actor = "gm"
    await offTable(id, async () => {
        const board = await read(true)
        await ok(show("single", !board.items[0].hidden, board.items[0]), { draft: true, version: board.version })
    })
    await ok({ action: "edit", targets: refs(now), patch: { locked: true } })
    expect(rows().map((row) => row.result)).toEqual(["success", "conflict", expect.stringMatching(/refused|conflict/), "success"])
    const text = JSON.stringify(rows())
    for (const secret of ["Goblin", t.id, id, sceneId, npcs["Goblin espião"]]) expect(text).not.toContain(secret)
})
it("uma falha ao registrar não muda o resultado do comando", async () => {
    await add("A", 35)
    const t = (await tokens()).A
    vi.spyOn(logger, "info").mockImplementation(() => {
        throw Error("coletor fora do ar")
    })
    expect((await call(show("single", true, t))).status).toBe(200)
    expect((await call(show("single", true, t))).status).toBe(409)
    expect(await hidden()).toEqual({ A: true })
})
