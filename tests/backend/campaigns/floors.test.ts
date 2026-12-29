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
import { GET as thumbnail } from "@/app/api/campaigns/[id]/table/thumbnail/[version]/route"
import { normal } from "@/features/campaigns/vision/schema"
import { draftTokens, tableTokens } from "@/features/campaigns/server/tokens"
import { admit } from "@/features/campaigns/server/realtime/room"
import { controller } from "@/features/hocuspocus/server/controller"
import { Barriers } from "@/features/campaigns/models/barriers"
import type { Graph } from "@/features/campaigns/barriers/schema"
import { tools } from "@/features/campaigns/server/tools"
import { GESTURE_TTL } from "@/features/campaigns/table/gestures"
import { Assembly, type Batch, type Fragment } from "@/features/campaigns/vision/reconciliation"
import { Doc } from "yjs"
import { adventureRoute } from "@/features/campaigns/server/adventures/route"
import { sweepCopies } from "@/features/campaigns/server/adventures/worker"
import { holdCopyWorker } from "@/features/campaigns/server/adventures/wake"
import type { CopyDto } from "@/features/campaigns/adventures/types"
import { POST as editTable } from "@/app/api/campaigns/[id]/table/commands/route"
import { offTable } from "./legacy-draft"

const m = vi.hoisted(() => ({ actor: "gm", publish: vi.fn(), audit: vi.fn() }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: m.audit }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: m.publish }))
vi.mock("@/lib/storage/s3", () => ({ getFileObject: vi.fn(), copyFile: vi.fn(), deleteFile: vi.fn() }))
vi.mock("@/features/auth/server/actor", () => ({ requirePermissionActor: async () => ({ id: m.actor }) }))
vi.mock("@/features/perfix/server/access", () => ({
    roleRows: async () => [{ id: "r", ativo: true, permissoes: ["campaigns.play"] }],
    resolveAccess: async (userId: string) => ({ userId, realUserId: userId }),
    requireAccess: async () => ({ userId: m.actor, realUserId: m.actor, viewAsHeader: "none" }),
    requirePermissions: vi.fn(),
}))
vi.mock("@/features/auth/auth-options", () => ({ currentSessionVersion: async () => 1 }))
vi.mock("@/features/hocuspocus/server/controller", () => ({ controller: vi.fn() }))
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
    const models = [CampaignModel, MemberModel, FloorSeats, Passages, Places, Transitions, MapAssets, Maps, MapVersions, Characters, Npcs, Scenes, SceneOperations, Changes, TableOps, TokenOps, Tokens, Barriers]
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
    const selection = (await CampaignModel.findById(id).lean())!.table?.selection ?? 0
    const res = await as("gm", () => sceneAction(req("POST", undefined, { "If-Match": String(row!.revision), "X-Table-Version": String(version), "X-Table-Selection": String(selection) }), at([sceneId, "activate"])))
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
    for (const read of [tokens("ana", upper), as("ana", () => image(req("GET", undefined, {}, `http://localhost/?scene=${upper}`), file())), as("ana", () => thumbnail(req("GET", undefined, {}, `http://localhost/?scene=${upper}`), file()))]) {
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
/**
 * Para a validade dos gestos: a data fica parada e os temporizadores deles não disparam. Os demais seguem reais, porque
 * o driver do Mongo depende deles.
 */
function holdGestures() {
    const start = globalThis.setTimeout
    vi.useFakeTimers({ toFake: ["Date"] })
    const timers = vi
        .spyOn(globalThis, "setTimeout")
        .mockImplementation(((run: () => void, ms?: number) => start(run, ms === GESTURE_TTL ? 2 ** 31 - 1 : ms)) as typeof setTimeout)
    return () => {
        timers.mockRestore()
        vi.useRealTimers()
    }
}
/** Sala real do térreo, com só a conexão de rede simulada. */
async function openRoom() {
    let receive!: Parameters<typeof controller>[1], close!: Parameters<typeof controller>[2]
    const doc = new Doc(),
        send = vi.fn(),
        // A conexão antiga continua entregando pacotes depois de revogada, como numa aba que ainda não leu o aviso.
        revoke = vi.fn()
    vi.mocked(controller).mockImplementation(async (_, onEvent, end) => {
        receive = onEvent
        close = end
        const grant = async (clientId: number) => ({ id: String(clientId), token: "", until: Date.now() + 30000, url: "", name: "" })
        return { send, revoke, grant, close: end, doc, flush: async () => {} } as never
    })
    const { accessVersion } = (await CampaignModel.findById(id).lean())!
    for (const [i, user] of ["gm", "ana", "bia"].entries()) {
        const peer = i + 1
        await admit({ id, sceneId: ground, version, accessVersion }, { id: user, realUserId: user, viewAs: "none", sessionVersion: 1, expires: Date.now() + 600000 }, peer, true)
        receive({ id: String(peer), type: "join", payload: "" })
        await vi.waitFor(() => expect(send).toHaveBeenCalledWith(String(peer), expect.objectContaining({ type: "roster" })))
    }
    return {
        send,
        revoke,
        message: (peer: string, data: object) => receive({ id: peer, type: "message", payload: JSON.stringify(data) }),
        close() {
            close("scene")
            doc.destroy()
        },
    }
}
it("a troca pelo seletor desliga só o jogador do andar anterior, mesmo com a conexão antiga ainda aberta", async () => {
    expect((await cross("ana", await addPassage(), [wolf])).status).toBe(200)
    const { send, revoke, message, close } = await openRoom()
    const cursor = (peer: string) => message(peer, { type: "cursor", point: { x: 105, y: 105 } }),
        cursors = () => send.mock.calls.filter(([to, data]) => to === "1" && data.type === "cursor").map(([, data]) => data.id)
    try {
        cursor("2")
        await vi.waitFor(() => expect(cursors()).toEqual(["2"]))
        expect((await as("ana", () => chooseFloor(req("POST", { sceneId: upper }), at()))).status).toBe(200)
        expect(revoke.mock.calls).toEqual([["2"]])
        cursor("2")
        cursor("3")
        await vi.waitFor(() => expect(cursors()).toContain("3"))
        expect(cursors()).toEqual(["2", "3"])
        // O mestre visita outro andar em uma aba sem perder a que está neste.
        expect((await as("gm", () => chooseFloor(req("POST", { sceneId: upper }), at()))).status).toBe(200)
        expect(revoke).toHaveBeenCalledTimes(1)
    } finally {
        close()
    }
})
it("a troca pelo seletor encerra o arrasto e o gesto reservados por HTTP, que não voltam com o jogador", async () => {
    expect((await cross("ana", await addPassage(), [wolf])).status).toBe(200)
    const headers = { "If-Match": String(version), "X-Access-Version": String((await CampaignModel.findById(id).lean())!.accessVersion), "X-Scene": ground },
        cmd = { action: "move", targets: [{ id: lia.id, revision: 1 }], position: { x: 105, y: 175 }, free: false },
        gestures = { params: Promise.resolve({ id, path: ["gestures"] }) }
    let sequence = 0
    const read = async (res: Response) => {
        expect(res.status).toBe(200)
        return (await res.json()).data
    }
    const drag = async (gesture: string, ticket = "") =>
        read(
            await as("ana", () =>
                tableTokens(req("POST", cmd, { ...headers, "X-Sequence": String(++sequence), "X-Gesture": gesture, "X-Reservation": ticket }), gestures),
            ),
        )
    const tool = async (body: object) => read(await as("ana", () => tools(req("POST", body, headers), gestures)))
    const point = (session: string, sequence: number) => tool({ session, sequence, visual: { kind: "pointer", at: { x: 105, y: 105 } } })
    const choose = async (sceneId: string) => expect((await as("ana", () => chooseFloor(req("POST", { sceneId }), at()))).status).toBe(200)

    // "Expirou" e "foi encerrado" respondem igual: com o prazo parado, só a troca de andar explica as recusas.
    const release = holdGestures()
    try {
        const running = await drag("start", (await drag("reserve")).ticket),
            { ticket } = await drag("reserve"),
            { session } = await tool({ session: "reserve" })
        expect(running).toMatchObject({ accepted: true })
        expect(await point(session, 1)).toEqual({ synced: true })
        await choose(upper)
        await choose(ground)
        // Passa do intervalo mínimo entre quadros (50 ms), ainda longe do prazo.
        vi.setSystemTime(Date.now() + 100)
        expect(await drag(running.drag)).toMatchObject({ synced: false, rejected: "expired" })
        expect(await drag("start", ticket)).toEqual({ drag: null, accepted: false })
        expect(await point(session, 2)).toEqual({ synced: false, rejected: "expired" })
        expect(await drag("start", (await drag("reserve")).ticket)).toMatchObject({ accepted: true })
        expect(await point((await tool({ session: "reserve" })).session, 1)).toEqual({ synced: true })
    } finally {
        release()
    }
})
/** Parede vertical inteira em `x`, com uma porta opcional na altura da escada. */
async function wall(sceneId: string, x: number, door?: { open: boolean }) {
    const [a, b, line] = [uuid(), uuid(), uuid()]
    const live: Graph = {
        enabled: true,
        vertices: [
            { id: a, x, y: 0, revision: 0 },
            { id: b, x, y: 700, revision: 0 },
        ],
        walls: [{ id: line, a, b, revision: 0 }],
        doors: door ? [{ id: uuid(), wall: line, start: 0.1, end: 0.2, locked: false, secret: false, revision: 0, ...door }] : [],
    }
    await Barriers.replaceOne({ campaignId: id, sceneId }, { campaignId: id, sceneId, live, stamp: uuid() }, { upsert: true })
}
it("o alcance é de cada token: parede ou porta fechada separa o herói da escada que o pet enxerga", async () => {
    await Tokens.updateOne({ id: wolf.id }, { $set: { "live.position": { x: 245, y: 105 } } })
    // A parede em x=160 passa entre a heroína (x=105) e a escada (x=180); o pet está do lado da escada.
    const stairs = await addPassage({ a: { sceneId: ground, x: 180, y: 105 } }),
        reach = async () => (await board("ana")).passages?.find((p) => p.id === stairs)?.reach
    expect((await reach())?.sort()).toEqual([lia.id, wolf.id].sort())
    for (const door of [undefined, { open: false }]) {
        await wall(ground, 160, door)
        expect(await reach()).toEqual([wolf.id])
        expect(await (await cross("ana", stairs, [lia, wolf])).json()).toMatchObject({ code: "PASSAGE_FAR" })
        expect((await stored(wolf))[0].sceneId).toBe(ground)
    }
    await wall(ground, 160, { open: true })
    expect((await cross("ana", stairs, [lia, wolf])).status).toBe(200)
})
it("a porta fechada e reaberta na mesa atualiza o alcance no quadro que o jogador recebe pela sala", async () => {
    await Tokens.updateOne({ id: wolf.id }, { $set: { "live.position": { x: 245, y: 105 } } })
    const stairs = await addPassage({ a: { sceneId: ground, x: 180, y: 105 } })
    await wall(ground, 160, { open: true })
    const { send, message, close } = await openRoom()
    /** Último quadro completo entregue à conexão da Ana. */
    const reach = () => {
        const assembly = new Assembly()
        let last: Batch | undefined
        for (const [to, part] of send.mock.calls) if (to === "2" && part.type === "perspective") last = assembly.append(part as Fragment) ?? last
        return last?.board.passages?.find((p) => p.id === stairs)?.reach?.toSorted()
    }
    const door = async (open: boolean) => {
        const { live, stamp } = (await Barriers.findOne({ campaignId: id, sceneId: ground }).lean())!,
            operation = uuid()
        const graph = { enabled: live!.enabled, vertices: live!.vertices, walls: live!.walls, doors: live!.doors.map((d) => ({ ...d, open })) }
        message("1", { type: "command", kind: "barriers", operation, cmd: { action: "replace", stamp, graph } })
        await vi.waitFor(() => expect(send).toHaveBeenCalledWith("1", expect.objectContaining({ type: "ack", operation })))
    }
    try {
        await door(false)
        expect(reach()).toEqual([wolf.id])
        await door(true)
        expect(reach()).toEqual([lia.id, wolf.id].toSorted())
        await door(false)
        expect(reach()).toEqual([wolf.id])
    } finally {
        close()
    }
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
it.each([
    ["andou", "aprovou"],
    ["andou", "trouxe de volta"],
    ["ficou parado", "aprovou"],
    ["ficou parado", "trouxe de volta"],
    ["andou", "aprovou, e ele andou no outro andar"],
])("a aventura copiada depois de um pedido em que o NPC %s e o mestre %s não leva posição de jogo", async (walk, end) => {
    holdCopyWorker(true)
    const stairs = await addPassage({ mode: "request" }),
        target = uuid(),
        access = (await CampaignModel.findById(id).lean())!.accessVersion
    expect(await (await cross("ana", stairs, [wolf], { operation: target })).json()).toMatchObject({ data: { status: "pending" } })
    if (walk === "andou") {
        const cmd = { action: "move", targets: [{ id: wolf.id, revision: wolf.revision }], position: { x: 175, y: 175 }, free: false }
        const res = await as("ana", () => editTable(req("POST", { kind: "tokens", cmd }, { "If-Match": String(version), "X-Access-Version": String(access), "X-Scene": ground }), at()))
        expect(res.status).toBe(200)
        expect((await stored(wolf))[0].live!.position).toEqual({ x: 175, y: 175 })
    }
    expect((await go("gm", { action: "approve", target })).status).toBe(200)
    expect((await stored(wolf))[0].sceneId).toBe(upper)
    expect((await Transitions.findOne({ operation: target }).lean())!.departure).toBeGreaterThan(0)
    if (end === "trouxe de volta") {
        expect((await go("gm", { action: "return", target }, upper)).status).toBe(200)
        expect((await Transitions.findOne({ operation: target }).lean())!.returnDeparture).toBeGreaterThan(0)
    }
    if (end.includes("outro andar")) {
        const cmd = { action: "move", targets: [{ id: wolf.id, revision: (await stored(wolf))[0].live!.revision }], position: { x: 595, y: 595 }, free: true }
        const access = (await CampaignModel.findById(id).lean())!.accessVersion
        const res = await as("gm", () => editTable(req("POST", { kind: "tokens", cmd }, { "If-Match": String(version), "X-Access-Version": String(access), "X-Scene": upper }), at()))
        expect(res.status, JSON.stringify(await res.json())).toBe(200)
        // Dois processos no mesmo segundo: os ids saem como pedido < movimento de cima < movimento de baixo.
        for (const [sceneId, order] of [[upper, "1"], [ground, "2"]]) {
            const [move] = await TableOps.collection.find({ campaignId: id, sceneId, kind: "tokens" }).sort({ _id: -1 }).toArray()
            await TableOps.collection.deleteOne({ _id: move._id })
            await TableOps.collection.insertOne({ ...move, _id: new mongoose.Types.ObjectId(`${"f".repeat(23)}${order}`) })
        }
    }

    const call = async (path: string[], body?: object) => {
        const res = await as("gm", () => (adventureRoute as unknown as typeof transitions)(req(body ? "POST" : "GET", body, {}, `http://localhost/api/campaigns/adventures/${path.join("/")}`), at(path) as never))
        const json = await res.json()
        expect(res.status, JSON.stringify(json)).toBeLessThan(300)
        return json.data as CopyDto
    }
    const { id: copy } = await call(["copies"], { sourceId: id, version: "prepared", selection: { all: true, nodes: [], entries: [], scenes: [], maps: [], materials: [], without: [] }, target: { kind: "adventure", name: "Farol" }, current: [] })
    await sweepCopies({ schedule: false })
    const done = await call(["copies", copy])
    expect(done.state).toBe("ready")
    const base = done.target.id
    const saved = await Tokens.find({ campaignId: base }).lean()
    // Quem andou perdeu o lugar de antes quando a troca apagou o desfazer: melhor faltar do que levar onde o grupo o deixou.
    if (walk === "andou") return expect(saved).toEqual([])
    expect(saved).toMatchObject([{ live: null, draft: { name: "Lobo", position: wolf.position } }])
    expect((await Scenes.findById(saved[0].sceneId).lean())!.name).toBe("Térreo")
})
it("liberar vale pela passagem de agora: trancada, secreta, só do mestre ou atrás de parede não passa", async () => {
    const stairs = await addPassage({ mode: "request" }),
        operation = uuid()
    const edit = async (patch: Partial<PassageInput>) => {
        const { revision } = (await Passages.findById(stairs).lean())!
        const res = await as("gm", () =>
            editPlace(req("PATCH", passage({ mode: "request", ...patch }), { "If-Match": String(revision) }), at([place, "passages", stairs])),
        )
        expect(res.status).toBe(200)
    }
    expect((await cross("ana", stairs, [lia], { operation })).status).toBe(200)
    const approve = async () => (await go("gm", { action: "approve", target: operation })).json()
    for (const [patch, code] of [
        [{ locked: true }, "PASSAGE_LOCKED"],
        [{ secret: true }, "PASSAGE_REFUSED"],
        [{ mode: "master" }, "PASSAGE_REFUSED"],
    ] as const) {
        await edit(patch)
        expect(await approve()).toMatchObject({ code })
    }
    await edit({})
    // Uma parede fechada depois do pedido também separa o personagem da escada.
    await edit({ a: { sceneId: ground, x: 175, y: 105 } })
    await Tokens.updateOne({ id: wolf.id }, { $set: { "live.position": { x: 245, y: 105 } } })
    await wall(ground, 150)
    expect(await approve()).toMatchObject({ code: "PASSAGE_FAR" })
    expect((await stored(lia))[0].sceneId).toBe(ground)
    expect((await floor("gm")).requests).toHaveLength(1)
    await Barriers.deleteMany({ campaignId: id })
    expect(await approve()).toMatchObject({ data: { status: "done" } })
    expect((await stored(lia))[0].sceneId).toBe(upper)
})
it("duas abas pedindo ao mesmo tempo deixam um pedido só", async () => {
    const stairs = await addPassage({ mode: "request" })
    for (let round = 0; round < 5; round++) {
        const answers = await Promise.all([lia, wolf].map((t) => cross("ana", stairs, [t])))
        expect(answers.map((r) => r.status).sort()).toEqual([200, 409])
        expect(await answers.find((r) => r.status === 409)!.json()).toMatchObject({ code: "PASSAGE_PENDING" })
        const open = await Transitions.find({ campaignId: id, status: "pending" }).lean()
        expect(open).toHaveLength(1)
        expect((await go("ana", { action: "cancel", target: open[0].operation })).status).toBe(200)
    }
    // O banco garante a regra mesmo sem a consulta que vem antes; outro jogador pode ter o próprio pedido.
    const row = { campaignId: id, version, status: "pending", signature: "", createdAt: new Date(), tokens: [], moved: [], from: ground, to: upper, actor: "ana" }
    const save = (memberId: string) => Transitions.collection.insertOne({ ...row, memberId, operation: uuid() } as never)
    await save(members.ana)
    await expect(save(members.ana)).rejects.toMatchObject({ code: 11000 })
    await save(members.bia)
})
it("o rascunho antigo viaja com a própria base: aplicar na mesa leva só o que o mestre mudou nele", async () => {
    const access = (await CampaignModel.findById(id).lean())!.accessVersion
    const prepare = async (patch: object) => {
        const row = (await Scenes.findById(ground).lean())!,
            { live, draft } = (await stored(lia))[0]
        const cmd = { action: "edit", targets: [{ id: lia.id, revision: Math.max(live!.revision, draft?.revision ?? 0) }], patch }
        const res = await offTable(id, () => as("gm", () =>
            draftTokens(req("POST", cmd, { "If-Match": String(row.revision) }), { params: Promise.resolve({ id, sceneId: ground, path: ["commands"] }) } as never),
        ))
        expect(res.status).toBe(200)
    }
    const play = async (patch: object, sceneId: string) => {
        const { live } = (await stored(lia))[0]
        const res = await as("gm", () =>
            editTable(
                req(
                    "POST",
                    { kind: "tokens", cmd: { action: "edit", targets: [{ id: lia.id, revision: live!.revision }], patch } },
                    { "If-Match": String(version), "X-Access-Version": String(access), "X-Scene": sceneId },
                ),
                at(),
            ),
        )
        expect(res.status).toBe(200)
    }
    const transfer = async (from: string, to: string) => {
        const { live } = (await stored(lia))[0]
        expect((await go("gm", { action: "transfer", to, tokens: [{ id: lia.id, revision: live!.revision }] }, from)).status).toBe(200)
    }
    await prepare({ name: "Lia Ferida" })
    await play({ rotation: 90 }, ground)
    await transfer(ground, upper)
    const apply = async () => {
        const row = (await Scenes.findById(upper).lean())!
        return as("gm", () => sceneAction(req("POST", undefined, { "If-Match": String(row.revision), "X-Table-Version": String(version) }), at([upper, "apply"])))
    }
    // Mostrar o andar não leva o rascunho junto.
    await activate(upper)
    expect((await stored(lia))[0]).toMatchObject({ live: { name: "Lia" }, draft: { name: "Lia Ferida" } })
    expect((await apply()).status).toBe(200)
    const [row] = await stored(lia)
    expect(row).toMatchObject({ sceneId: upper, live: { name: "Lia Ferida", rotation: 90 } })
    expect(row).not.toHaveProperty("draft")
    // O mesmo campo mudado dos dois lados continua sendo conflito depois da troca.
    await transfer(upper, ground)
    await prepare({ rotation: 180 })
    await play({ rotation: 270 }, ground)
    await transfer(ground, upper)
    expect((await apply()).status).toBe(409)
    expect((await stored(lia))[0].live!.rotation).toBe(270)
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
