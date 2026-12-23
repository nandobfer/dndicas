import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { NextRequest } from "next/server"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { FloorSeats, Passages, Places, Transitions } from "@/features/campaigns/models/floors"
import { MapAssets, Maps, MapVersions } from "@/features/campaigns/models/maps"
import { Characters, Npcs } from "@/features/campaigns/models/preparation"
import { SceneOperations, Scenes } from "@/features/campaigns/models/scenes"
import { Changes, TableOps } from "@/features/campaigns/models/table-operations"
import { TokenOps, Tokens } from "@/features/campaigns/models/tokens"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { newToken, type Board, type Token } from "@/features/campaigns/tokens/schema"
import type { FloorState, PassageInput } from "@/features/campaigns/floors/schema"
import { closers, invalidateRooms } from "@/features/hocuspocus/server/lifecycle"
import { floorsOf, sequenceOf } from "@/features/campaigns/server/floors/access"
import { DELETE as removePlace, PATCH as editPlace, POST as createPlace, GET as readPlaces } from "@/app/api/campaigns/[id]/places/[[...path]]/route"
import { DELETE as removeScene, POST as sceneAction } from "@/app/api/campaigns/[id]/scenes/[[...path]]/route"
import { GET as floorState, POST as chooseFloor } from "@/app/api/campaigns/[id]/table/floor/route"
import { POST as transitions } from "@/app/api/campaigns/[id]/table/transitions/route"
import { GET as table } from "@/app/api/campaigns/[id]/table/route"
import { GET as image } from "@/app/api/campaigns/[id]/table/image/[version]/route"
import { normal } from "@/features/campaigns/vision/schema"
import { tableTokens } from "@/features/campaigns/server/tokens"
import { POST as editTable } from "@/app/api/campaigns/[id]/table/commands/route"

const m = vi.hoisted(() => ({ actor: "gm", publish: vi.fn(), audit: vi.fn() }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: m.audit }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: m.publish }))
vi.mock("@/lib/storage/s3", () => ({ getFileObject: vi.fn() }))
vi.mock("@/features/auth/server/actor", () => ({ requirePermissionActor: async () => ({ id: m.actor }) }))
vi.mock("@/features/perfix/server/access", () => ({ roleRows: async () => [{ id: "r", ativo: true, permissoes: ["campaigns.play"] }] }))
vi.mock("@/features/users/models/user", () => ({
    User: { find: () => ({ select: () => ({ lean: async () => ["gm", "ana", "bia"].map((_id) => ({ _id, roles: ["r"] })) }) }) },
}))

const oid = () => String(new mongoose.Types.ObjectId()),
    uuid = () => crypto.randomUUID()
let db: MongoMemoryReplSet
let id: string, ground: string, upper: string, place: string, version: number
let members: { gm: string; ana: string; bia: string }
let lia: Token, bruna: Token, wolf: Token

beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
    const models = [CampaignModel, MemberModel, FloorSeats, Passages, Places, Transitions, MapAssets, Maps, MapVersions, Characters, Npcs, Scenes, SceneOperations, Changes, TableOps, TokenOps, Tokens]
    await Promise.all(models.map((model) => (model as unknown as mongoose.Model<never>).createIndexes()))
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await db?.stop()
}, 30000)

const as = <T,>(actor: string, run: () => Promise<T>) => {
    m.actor = actor
    return run()
}
async function scene(name: string) {
    const entry = { campaignId: id, operation: uuid(), createdBy: "gm" }
    const asset = await MapAssets.create({ ...entry, width: 700, height: 700, state: "ready", storageKey: name, mimeType: "image/png" })
    const map = new Maps({ ...entry, status: "active", name })
    const v = await MapVersions.create({ ...entry, mapId: String(map._id), version: 1, assetId: String(asset._id), grid: initialGrid, calibrated: true })
    map.currentVersionId = String(v._id)
    await map.save()
    const row = await Scenes.create({ campaignId: id, createdBy: "gm", updatedBy: "gm", revision: 1, name, mapId: String(map._id), mapVersionId: String(v._id), grid: initialGrid })
    return String(row._id)
}
async function put(sceneId: string, live: Token) {
    await Tokens.create({ campaignId: id, sceneId, id: live.id, live })
    return live
}
async function hero(userId: "ana" | "bia", name: string, position: Token["position"]) {
    const row = await Characters.create({
        campaignId: id,
        createdBy: userId,
        memberId: members[userId],
        operation: uuid(),
        sheet: { name, slug: name.toLowerCase(), userId, level: 1, hpCurrent: 7, conditions: ["envenenado"] },
    })
    return put(ground, newToken({ kind: "character", characterId: String(row._id), name }, oid(), 1, position, 1))
}
const req = (method: string, body?: unknown, headers: Record<string, string> = {}, url = "http://localhost/") =>
    new NextRequest(url, { method, headers: { "X-Operation": uuid(), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
const at = (path: string[] = []) => ({ params: Promise.resolve({ id, path }) })
const file = () => ({ params: Promise.resolve({ id, version: String(version) }) })
const where = (sceneId: string) => ({ sceneId, x: 105, y: 105 })
const passage = (patch: Partial<PassageInput> = {}): PassageInput => ({
    kind: "stairs",
    name: "Escada",
    mode: "free",
    direction: "both",
    locked: false,
    secret: false,
    a: where(ground),
    b: { sceneId: upper, x: 385, y: 385 },
    ...patch,
})
async function addPassage(patch: Partial<PassageInput> = {}) {
    const res = await as("gm", () => createPlace(req("POST", passage(patch)), at([place, "passages"])))
    expect(res.status).toBe(201)
    return String((await res.json()).data.id)
}
async function activate(sceneId = ground) {
    const row = await Scenes.findById(sceneId).lean()
    const res = await as("gm", () => sceneAction(req("POST", undefined, { "If-Match": String(row!.revision), "X-Table-Version": String(version) }), at([sceneId, "activate"])))
    expect(res.status).toBe(200)
    version = (await res.json()).data.version
}
const go = (actor: string, input: object, sceneId = ground, headers: Record<string, string> = {}) =>
    as(actor, () => transitions(req("POST", { operation: uuid(), ...input }, { "If-Match": String(version), "X-Scene": sceneId, ...headers }), at()))
const cross = (actor: string, id: string, tokens: Token[], extra: object = {}, sceneId = ground) =>
    go(actor, { action: "cross", passage: id, tokens: tokens.map((t) => ({ id: t.id, revision: t.revision })), ...extra }, sceneId)
const floor = async (actor: string) => (await (await as(actor, () => floorState(req("GET"), at()))).json()).data as FloorState
const tokens = (actor: string, sceneId?: string) => as(actor, () => tableTokens(req("GET", undefined, sceneId ? { "X-Scene": sceneId } : {}), at()))
const board = async (actor: string, sceneId?: string) => (await (await tokens(actor, sceneId)).json()).data as Board
const stored = async (t: Token) => Tokens.find({ campaignId: id, id: t.id }).lean()

beforeEach(async () => {
    vi.clearAllMocks()
    m.actor = "gm"
    version = 0
    id = String((await CampaignModel.create({ name: "Mesa", ownerId: "gm" }))._id)
    const member = async (userId: string) =>
        String((await MemberModel.create({ campaignId: id, userId, role: userId === "gm" ? "owner" : "player", primaryColor: "#ffffff" }))._id)
    members = { gm: await member("gm"), ana: await member("ana"), bia: await member("bia") }
    ground = await scene("Térreo")
    upper = await scene("Torre")
    lia = await hero("ana", "Lia", { x: 105, y: 105 })
    bruna = await hero("bia", "Bruna", { x: 595, y: 595 })
    const npc = await Npcs.create({
        campaignId: id,
        createdBy: "gm",
        operation: uuid(),
        controllerMemberId: members.ana,
        permissions: { move: true },
        hpMax: 9,
        hpCurrent: 4,
        instanceNumber: 1,
        sourceKind: "custom",
        statBlock: { name: "Lobo" },
        masterNotes: "privado",
    })
    wolf = await put(ground, {
        ...newToken({ kind: "npc", npcId: String(npc._id), name: "Lobo" }, oid(), 1, { x: 175, y: 105 }, 2),
        sight: { ...normal, member: members.ana },
    })
    const res = await createPlace(
        req("POST", {
            name: "Farol",
            unit: "m",
            floors: [
                { sceneId: ground, name: "Térreo", elevation: 0 },
                { sceneId: upper, name: "Lanterna", elevation: 6 },
            ],
        }),
        at(),
    )
    expect(res.status).toBe(201)
    place = String((await res.json()).data.id)
    await activate()
    m.publish.mockClear()
})

it("publica todos os andares juntos e cada participante abre o próprio", async () => {
    const campaign = (await CampaignModel.findById(id).lean())!
    expect(floorsOf(campaign).map((f) => [f.sceneId, f.label, f.elevation])).toEqual([
        [ground, "Térreo", 0],
        [upper, "Lanterna", 6],
    ])
    expect(campaign.table!.activeScene!.sceneId).toBe(ground)
    expect(await floor("ana")).toMatchObject({ current: ground, floors: [{ id: ground, name: "Térreo" }], requests: [] })
    // O jogador não recebe o nome nem a existência do outro andar.
    expect(JSON.stringify(await floor("ana"))).not.toMatch(new RegExp(`${upper}|Lanterna|recent`))
    const gm = await floor("gm")
    expect(gm.floors.map((f) => f.members)).toEqual([[members.ana, members.bia], []])
    const seen = (await (await as("ana", () => table(req("GET"), at()))).json()).data
    expect(seen.activeScene).toMatchObject({ id: ground, floor: { name: "Térreo", elevation: 0, unit: "m" } })
    expect(seen.activeScene.image).toContain(`?scene=${ground}`)
})
it("recusa o andar que não é do participante em toda leitura e deixa o mestre visitar", async () => {
    for (const read of [tokens("ana", upper), as("ana", () => image(req("GET", undefined, {}, `http://localhost/?scene=${upper}`), file()))]) {
        const res = await read
        expect(res.status).toBe(409)
        expect(await res.json()).toMatchObject({ code: "FLOOR_CHANGED" })
    }
    expect((await as("ana", () => chooseFloor(req("POST", { sceneId: upper }), at()))).status).toBe(409)
    expect((await tokens("gm", upper)).status).toBe(200)
    expect((await as("gm", () => chooseFloor(req("POST", { sceneId: upper }), at()))).status).toBe(200)
    expect((await floor("gm")).current).toBe(upper)
    expect((await floor("ana")).current).toBe(ground)
})
it("atravessa com o mesmo token, sem tocar em ficha, PV, condições ou controle", async () => {
    const stairs = await addPassage(),
        before = await Characters.find({ campaignId: id }).lean(),
        npcs = await Npcs.find({ campaignId: id }).lean()
    expect((await board("ana")).passages).toMatchObject([{ id: stairs, toward: "up", reach: expect.arrayContaining([lia.id, wolf.id]) }])
    expect((await board("bia")).passages?.[0]?.reach ?? []).toEqual([])
    m.publish.mockClear()
    const res = await cross("ana", stairs, [lia, wolf])
    expect(await res.json()).toMatchObject({ data: { status: "done", sceneId: upper } })
    for (const t of [lia, wolf]) {
        const rows = await stored(t)
        expect(rows).toHaveLength(1)
        expect(rows[0].sceneId).toBe(upper)
        expect({ ...rows[0].live, position: 0, revision: 0 }).toEqual({ ...t, position: 0, revision: 0 })
    }
    const [a, b] = await Promise.all([lia, wolf].map(async (t) => (await stored(t))[0].live!.position))
    expect(a).toEqual({ x: 385, y: 385 })
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(70)
    expect(await Characters.find({ campaignId: id }).lean()).toEqual(before)
    expect(await Npcs.find({ campaignId: id }).lean()).toEqual(npcs)
    expect(await floor("ana")).toMatchObject({ current: upper })
    expect((await floor("bia")).current).toBe(ground)
    // Origem e destino são avisados; quem só está na origem não recebe nada do destino.
    const sent = m.publish.mock.calls.filter(([channels]) => channels.includes("private-campaigns-u-bia"))
    expect(sent.length).toBeGreaterThan(0)
    expect(JSON.stringify(sent)).not.toContain(upper)
    expect((await tokens("ana", ground)).status).toBe(409)
    expect((await board("bia")).items.map((t) => t.id)).not.toContain(lia.id)
})
it("o pet que vai sozinho não tira o herói do jogador, que pode alternar entre os andares", async () => {
    const stairs = await addPassage()
    expect((await cross("ana", stairs, [wolf])).status).toBe(200)
    const state = await floor("ana")
    expect(state.current).toBe(ground)
    expect(state.floors.map((f) => f.id)).toEqual([ground, upper])
    expect((await as("ana", () => chooseFloor(req("POST", { sceneId: upper }), at()))).status).toBe(200)
    expect((await board("ana", upper)).items.map((t) => t.id)).toEqual([wolf.id])
})
it("só atravessa quem alcança, controla e enxerga uma passagem aberta e no sentido certo", async () => {
    const stairs = await addPassage()
    const refused = async (res: Response) => {
        expect(res.status).toBe(409)
        return (await res.json()).code
    }
    expect(await refused(await cross("ana", stairs, [bruna]))).toBe("PASSAGE_FAR")
    expect(await refused(await cross("ana", stairs, [{ ...lia, revision: 9 }]))).toBe("TABLE_STALE")
    expect(await refused(await cross("ana", await addPassage({ locked: true }), [lia]))).toBe("PASSAGE_LOCKED")
    const secret = await addPassage({ secret: true }),
        master = await addPassage({ mode: "master" }),
        arrival = await addPassage({ direction: "forward", a: { sceneId: upper, x: 385, y: 385 }, b: where(ground) })
    for (const hidden of [secret, master, arrival]) {
        expect(await refused(await cross("ana", hidden, [lia]))).toBe("PASSAGE_REFUSED")
        expect(JSON.stringify(await board("ana"))).not.toContain(hidden)
    }
    expect((await board("gm")).passages?.map((p) => p.id)).toEqual(expect.arrayContaining([secret, master, arrival]))
    expect((await stored(lia))[0].sceneId).toBe(ground)
})
it("recusa personagem repetido na chegada e falta de espaço sem mover ninguém", async () => {
    const stairs = await addPassage()
    const copy = await put(upper, { ...lia, id: oid() })
    let res = await cross("ana", stairs, [wolf, lia])
    expect(await res.json()).toMatchObject({ code: "FLOOR_REPEATED" })
    expect((await stored(wolf))[0].sceneId).toBe(ground)
    expect(((await (await as("gm", () => readPlaces(req("GET"), at()))).json()).data[0] as { repeated: string[] }).repeated).toEqual(["Lia"])
    await Tokens.deleteOne({ id: copy.id })
    await put(upper, { ...newToken({ kind: "npc", npcId: oid(), name: "Dragão" }, oid(), 1, { x: 350, y: 350 }, 1), size: { width: 10, height: 10 } })
    res = await cross("ana", stairs, [lia])
    expect(await res.json()).toMatchObject({ code: "FLOOR_FULL" })
    expect((await stored(lia))[0].sceneId).toBe(ground)
    expect(await Transitions.countDocuments({ campaignId: id })).toBe(0)
})
it("o mesmo pedido enviado duas vezes, ao mesmo tempo ou depois, troca uma vez só", async () => {
    const stairs = await addPassage(),
        operation = uuid()
    const first = await Promise.all([cross("ana", stairs, [lia], { operation }), cross("ana", stairs, [lia], { operation })])
    expect(first.map((r) => r.status)).toEqual([200, 200])
    expect(await (await cross("ana", stairs, [lia], { operation })).json()).toMatchObject({ data: { status: "done", repeated: true, sceneId: upper } })
    expect(await Transitions.countDocuments({ campaignId: id })).toBe(1)
    expect(await stored(lia)).toHaveLength(1)
    expect((await cross("ana", stairs, [wolf], { operation })).status).toBe(409)
})
it("o pedido espera o mestre, é conferido de novo e pode ser recusado ou cancelado", async () => {
    const stairs = await addPassage({ mode: "request" }),
        ask = async () => {
            const operation = uuid(),
                res = await cross("ana", stairs, [lia], { operation })
            expect(await res.json()).toMatchObject({ data: { status: "pending", sceneId: ground } })
            return operation
        }
    let target = await ask()
    expect((await cross("ana", stairs, [lia])).status).toBe(409)
    expect((await floor("ana")).requests).toMatchObject([{ operation: target, tokens: ["Lia"], passage: "Escada" }])
    expect(JSON.stringify((await floor("ana")).requests)).not.toContain(upper)
    expect((await floor("bia")).requests).toEqual([])
    expect((await go("ana", { action: "approve", target })).status).toBe(403)
    expect((await go("bia", { action: "cancel", target })).status).toBe(409)
    expect((await go("ana", { action: "cancel", target })).status).toBe(200)
    target = await ask()
    expect((await go("gm", { action: "refuse", target }, upper)).status).toBe(200)
    target = await ask()
    await Tokens.updateOne({ id: lia.id }, { $set: { "live.position": { x: 595, y: 105 } } })
    expect(await (await go("gm", { action: "approve", target })).json()).toMatchObject({ code: "PASSAGE_FAR" })
    await Tokens.updateOne({ id: lia.id }, { $set: { "live.position": lia.position } })
    // O mestre aprova de qualquer andar, e a segunda aba dele não repete a troca.
    expect((await go("gm", { action: "approve", target }, upper)).status).toBe(200)
    expect(await (await go("gm", { action: "approve", target })).json()).toMatchObject({ data: { status: "done", repeated: true } })
    expect((await floor("ana")).current).toBe(upper)
})
it("o mestre transfere qualquer token e traz de volta para o lugar de antes", async () => {
    expect((await go("ana", { action: "transfer", to: upper, tokens: [{ id: lia.id, revision: 1 }] })).status).toBe(403)
    const operation = uuid()
    const res = await go("gm", { action: "transfer", operation, to: upper, tokens: [{ id: bruna.id, revision: 1 }], position: { x: 245, y: 245 } })
    expect(await res.json()).toMatchObject({ data: { status: "done", sceneId: ground } })
    expect((await stored(bruna))[0]).toMatchObject({ sceneId: upper, live: { position: { x: 245, y: 245 } } })
    expect((await floor("bia")).current).toBe(upper)
    expect((await floor("gm")).recent).toMatchObject([{ operation, tokens: ["Bruna"], from: ground, to: upper }])
    expect((await go("gm", { action: "return", target: operation }, upper)).status).toBe(200)
    expect((await stored(bruna))[0]).toMatchObject({ sceneId: ground, live: { position: bruna.position } })
    expect((await floor("bia")).current).toBe(ground)
    expect((await floor("gm")).recent).toEqual([])
})
it("sai do grupo ao trocar de andar, inclusive quem sobrou sozinho nele", async () => {
    for (const t of [lia, wolf]) await Tokens.updateOne({ id: t.id }, { $set: { "live.groupId": "g" } })
    expect((await cross("ana", await addPassage(), [lia])).status).toBe(200)
    for (const t of [lia, wolf]) expect((await stored(t))[0].live).not.toHaveProperty("groupId")
})
it("desfazer na origem não traz de volta o token que saiu", async () => {
    const operation = uuid(),
        command = (cmd: object, op = uuid()) =>
            as("ana", () =>
                editTable(
                    req("POST", { kind: "tokens", cmd }, { "X-Operation": op, "If-Match": String(version), "X-Access-Version": String(access), "X-Scene": ground }),
                    at(),
                ),
            ),
        access = (await CampaignModel.findById(id).lean())!.accessVersion
    const res = await command({ action: "move", targets: [{ id: lia.id, revision: 1 }], position: { x: 105, y: 175 }, free: false }, operation)
    expect(res.status).toBe(200)
    expect((await board("ana")).undo).toBe(operation)
    const live = (await stored(lia))[0].live!
    expect((await cross("ana", await addPassage(), [live, wolf])).status).toBe(200)
    expect(await TableOps.countDocuments({ campaignId: id, state: "undo" })).toBe(0)
    expect((await stored(lia))[0].sceneId).toBe(upper)
})
it("a alteração de um andar não avança o contador do outro; a troca avança os dois", async () => {
    const counters = async () => {
        const c = (await CampaignModel.findById(id).lean())!
        return [sequenceOf(c, ground), sequenceOf(c, upper)]
    }
    const stairs = await addPassage(),
        start = await counters()
    expect((await go("gm", { action: "transfer", to: upper, tokens: [{ id: bruna.id, revision: 1 }] })).status).toBe(200)
    expect(await counters()).toEqual(start.map((n) => n + 1))
    const access = (await CampaignModel.findById(id).lean())!.accessVersion
    const res = await as("ana", () =>
        editTable(
            req(
                "POST",
                { kind: "tokens", cmd: { action: "move", targets: [{ id: lia.id, revision: 1 }], position: { x: 105, y: 175 }, free: false } },
                { "If-Match": String(version), "X-Access-Version": String(access), "X-Scene": ground },
            ),
            at(),
        ),
    )
    expect(res.status).toBe(200)
    expect(await counters()).toEqual([start[0] + 2, start[1] + 1])
    expect((await cross("ana", stairs, [wolf])).status).toBe(200)
})
it("encerra só as salas do andar alterado", () => {
    const [a, b, other] = [vi.fn(), vi.fn(), vi.fn()]
    closers.set(a, `${id}:${ground}`).set(b, `${id}:${upper}`).set(other, `${oid()}:${ground}`)
    invalidateRooms(id, ground)
    expect([a, b, other].map((f) => f.mock.calls.length)).toEqual([1, 0, 0])
    invalidateRooms(id)
    expect([a, b, other].map((f) => f.mock.calls.length)).toEqual([2, 1, 0])
    for (const close of [a, b, other]) closers.delete(close)
})
it("protege o que está na mesa e volta a uma cena só sem deixar rastro", async () => {
    const row = (await Scenes.findById(upper).lean())!
    const drop = () => as("gm", () => removeScene(req("DELETE", undefined, { "If-Match": String(row.revision), "X-Table-Version": String(version) }), at([upper])))
    expect((await drop()).status).toBe(409)
    const saved = (await Places.findById(place).lean())!
    const headers = { "If-Match": String(saved.revision) }
    expect((await as("gm", () => removePlace(req("DELETE", undefined, headers), at([place])))).status).toBe(409)
    const only = { name: "Farol", unit: "m", floors: [{ sceneId: ground, name: "Térreo", elevation: 0 }] }
    expect((await as("gm", () => editPlace(req("PATCH", only, headers), at([place])))).status).toBe(409)
    expect((await as("ana", () => readPlaces(req("GET"), at()))).status).toBe(403)
    const single = await scene("Praça")
    await activate(single)
    expect(await floor("ana")).toBeNull()
    const seen = (await (await as("ana", () => table(req("GET"), at()))).json()).data
    expect(seen.activeScene).not.toHaveProperty("floor")
    expect(seen.activeScene.image).not.toContain("?")
    expect(await board("ana")).not.toHaveProperty("passages")
    await addPassage()
    expect((await drop()).status).toBe(200)
    expect(await Passages.countDocuments({ campaignId: id })).toBe(0)
    expect((await Places.findById(place).lean())!.floors.map((f) => f.sceneId)).toEqual([ground])
})
