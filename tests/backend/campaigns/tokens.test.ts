import { POST as editTable } from "@/app/api/campaigns/[id]/table/commands/route"
import { route as editDraft } from "@/features/campaigns/server/barriers"
import { Barriers } from "@/features/campaigns/models/barriers"
import { corridor } from "./barrier-fixture"
import { offTable } from "./legacy-draft"
import { MOVE_BLOCKED } from "@/features/campaigns/barriers/blocked"
import { collect, outcomes } from "../telemetry/signals"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { Doc } from "yjs"
import { controller } from "@/features/hocuspocus/server/controller"
import { admit } from "@/features/campaigns/server/realtime/room"
import { Assembly } from "@/features/campaigns/vision/reconciliation"
import * as perception from "@/features/campaigns/vision/perception"
import { encodeWalls } from "@/features/campaigns/vision/scene"
import { resolveBlockingSegments } from "@/features/campaigns/barriers/geometry"
import { normal, daylight } from "@/features/campaigns/vision/schema"
let responsible: string
import { countedOutcomes } from "@/features/campaigns/models/counted-outcomes"
import { Changes, TableOps } from "@/features/campaigns/models/table-operations"
import { Drawings } from "@/features/campaigns/models/drawings"
import { newShape } from "@/features/campaigns/drawings/geometry"
import { initialOptions } from "@/features/campaigns/tools/measurements"
import { beforeAll, afterAll, beforeEach, expect, vi, it } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { NextRequest } from "next/server"
import { DomainError } from "@/lib/api/route"
import { closers } from "@/features/hocuspocus/server/lifecycle"
import { Gestures } from "@/features/campaigns/server/realtime/gestures"
import { reveal } from "@/features/campaigns/server/realtime/glimpses"
import { GESTURE_TTL } from "@/features/campaigns/table/gestures"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { Scenes } from "@/features/campaigns/models/scenes"
import { Npcs } from "@/features/campaigns/models/preparation"
import { TokenOps, Tokens, TokenAssets } from "@/features/campaigns/models/tokens"
import { collectOrphans } from "@/features/campaigns/server/token-assets"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { tableTokens, draftTokens, tokenService } from "@/features/campaigns/server/tokens"
import { GET as operationResult } from "@/app/api/campaigns/[id]/table/operations/[operationId]/route"
import { clearTokenGestures, pendingPreview, reserveDrag, startDrag } from "@/features/campaigns/server/token-realtime"
import { archiveCampaign } from "@/features/campaigns/server/campaigns"
import { GET as scenes } from "@/app/api/campaigns/[id]/scenes/[[...path]]/route"
import { Maps, MapAssets, MapVersions } from "@/features/campaigns/models/maps"
import { references, type Board } from "@/features/campaigns/tokens/schema"
const m = vi.hoisted(() => ({ actor: "gm", publish: vi.fn(), audit: vi.fn(), get: vi.fn(), remove: vi.fn() }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: m.audit }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: m.publish }))
vi.mock("@/lib/storage/s3", () => ({ getFileObject: m.get, deleteFile: m.remove }))
const permission = vi.hoisted(() => vi.fn())
vi.mock("@/features/auth/server/actor", () => ({ requirePermissionActor: permission }))
vi.mock("@/features/auth/auth-options", () => ({ currentSessionVersion: async () => 1 }))
vi.mock("@/features/hocuspocus/server/controller", () => ({ controller: vi.fn() }))
const snapshotAccess = vi.hoisted(() => vi.fn())
vi.mock("@/features/perfix/server/access", () => ({
    requireAccess: async (key: string) => ({ userId: (await permission(key)).id }),
    resolveAccess: snapshotAccess,
    requirePermissions: (access: { allowed: boolean }, key: string) => {
        if (!access.allowed || key !== "campaigns.play") throw new DomainError(403, "Acesso negado")
    },
}))
vi.mock("@/features/campaigns/server/table-realtime", () => ({ authorizedUsers: async () => ["gm", "p"], floorUsers: async () => ["gm", "p"], notifyScenes: vi.fn() }))
let db: MongoMemoryReplSet, id: string, sceneId: string, npcId: string
const point = { x: 35, y: 35 },
    position = { x: 106, y: 164 },
    pseudo = { kind: "pseudo", name: "segredo" }
const oid = () => String(new mongoose.Types.ObjectId())
beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
    await Promise.all(
        [Barriers, TableOps, Changes, Drawings, Tokens, TokenAssets, TokenOps, Scenes, Npcs, MemberModel, CampaignModel].map((model) =>
            model.createIndexes(),
        ),
    )
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await db?.stop()
})
beforeEach(async () => {
    vi.clearAllMocks()
    m.actor = "gm"
    permission.mockReset().mockImplementation(async () => ({ id: m.actor }))
    snapshotAccess.mockReset().mockImplementation(async () => ({ userId: m.actor, allowed: true }))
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
        controllerMemberId: String(player._id),
        permissions: { move: true, read: false, edit: false },
        portraitKey: "secret",
        masterNotes: "privado",
    })
})
it("reverte uma falha após escrever tokens e desenhos e recusa origem desatualizada", async () => {
    await call(add())
    const { created } = (await (await publishEdit("drawings", { action: "create", shape: area })).json()).data
    const targets = [{ ...references((await read()).items)[0], type: "token" }, ...created]
    const cmd = { action: "move", targets, delta: point }
    const fail = vi.spyOn(Changes, "insertMany").mockRejectedValueOnce(new DomainError(409, "Conflito"))
    try {
        expect((await publishEdit("group", cmd)).status).toBe(409)
    } finally {
        fail.mockRestore()
    }
    expect((await read()).items[0].position).toEqual(point)
    expect((await Drawings.findById(created[0].id))!.shape).toEqual(area)
    expect((await publishEdit("group", cmd)).status).toBe(200)
    expect((await publishEdit("group", { ...cmd, action: "paste" })).status).toBe(409)
    expect(await Drawings.countDocuments({ sceneId })).toBe(1)
})
it("mantém só 50 estados reversíveis e recupera a operação descartada sem repetir o efeito", async () => {
    const op = crypto.randomUUID(),
        cmd = { action: "create", shape: area }
    await publishEdit("drawings", cmd, op)
    for (let i = 0; i < 50; i++) expect((await publishEdit("drawings", cmd)).status).toBe(200)
    expect(await Changes.countDocuments({ sceneId })).toBe(50)
    expect(await Changes.exists({ operation: op })).toBeNull()
    expect((await (await publishEdit("drawings", cmd, op)).json()).data.repeated).toBe(true)
    expect(await Drawings.countDocuments({ sceneId })).toBe(51)
})
it("preserva a sala e o gesto do jogador ao editar o rascunho privado ou a cena na mesa", async () => {
    const gestures = new Gestures()
    const session = gestures.reserve("p", "tab", "r", 1, 0)!
    const close = vi.fn(() => gestures.current.clear())
    closers.set(close, id)
    try {
        expect(gestures.accept("p", "tab", session, 1, false, 10)).toBe(true)
        const cmd = { action: "create", origin: pseudo, position, free: true }
        const refused = await call(cmd, { draft: true })
        expect(refused.status).toBe(409)
        expect(await refused.json()).toMatchObject({ code: "SCENE_ON_TABLE" })
        expect((await offTable(id, () => call(cmd, { draft: true }))).status).toBe(200)
        expect((await call(cmd)).status).toBe(200)
        expect(close).not.toHaveBeenCalled()
        expect(gestures.accept("p", "tab", session, 2, false, 80)).toBe(true)
        expect((await publishEdit("drawings", { action: "create", shape: area })).status).toBe(200)
        expect(close).toHaveBeenCalled()
    } finally {
        closers.delete(close)
    }
})
function sceneAction(action: "duplicate" | "activate" | "apply" | "discard-pending" | "delete", target = sceneId, revision = 2, version = 1) {
    const path = action === "delete" ? [target] : [target, action]
    return scenes(
        new NextRequest("http://localhost/", {
            method: action === "delete" ? "DELETE" : "POST",
            headers: { "X-Operation": crypto.randomUUID(), "If-Match": String(revision), "X-Table-Version": String(version) },
        }),
        { params: Promise.resolve({ id, path }) },
    )
}
function call(
    body?: unknown,
    {
        draft = false,
        path = body ? ["commands"] : [],
        version = 1,
        operation = crypto.randomUUID() as string,
        sequence = 1,
        cancel = false,
        drag = "",
        ticket = "",
    } = {},
) {
    const params = { id, sceneId, path }
    return (draft ? draftTokens : tableTokens)(
        new NextRequest("http://localhost/?v=1", {
            method: body ? "POST" : "GET",
            body: JSON.stringify(body),
            headers: {
                "X-Operation": operation,
                "If-Match": String(version),
                "X-Sequence": String(sequence),
                ...(body && typeof body === "object" && "stamp" in body ? { "X-Access-Version": "1" } : {}),
                "X-Cancel": cancel ? "1" : "0",
                "X-Gesture": drag,
                "X-Reservation": ticket,
            },
        }),
        { params: Promise.resolve(params) },
    )
}
it("entrega movimento sem eco e resolve o UUID confirmado sem divulgar o token privado", async () => {
    permission.mockResolvedValue({ id: "gm", realUserId: "gm" })
    await call({ action: "create", origin: pseudo, position: point, free: true })
    const board: Board = (await (await call()).json()).data
    const operationId = crypto.randomUUID(),
        params = { id, path: ["commands"] }
    const req = () =>
        new NextRequest("http://localhost/", {
            method: "POST",
            headers: { "If-Match": "1", "X-Operation": operationId, "X-Access-Version": "1" },
            body: JSON.stringify({ action: "move", targets: references(board.items), position, free: true }),
        })
    m.audit.mockClear()
    m.publish.mockClear()
    const result = await tokenService(false, params, req(), { id: "gm", realUserId: "gm" }, true)
    const { data } = await result.json()
    expect(data.moved).toEqual([{ id: board.items[0].id, position, revision: data.revision }])
    expect((await tableTokens(req(), { params: Promise.resolve(params) })).status).toBe(200)
    expect(m.audit).toHaveBeenCalledOnce()
    expect(m.publish).not.toHaveBeenCalled()
    const lookup = async () =>
        (await (await operationResult(new NextRequest("http://localhost/"), { params: Promise.resolve({ id, operationId }) })).json()).data
            .result
    expect(await lookup()).toEqual({ kind: "tokens", revision: data.revision })
    permission.mockResolvedValue({ id: "p", realUserId: "p" })
    expect(await lookup()).toBeNull()
})
async function reserve(cmd: object): Promise<string> {
    const response = await call(cmd, { path: ["gestures"], drag: "reserve" })
    expect(response.status).toBe(200)
    return (await response.json()).data.ticket
}
async function begin(cmd: object, sequence = 1): Promise<string> {
    const offset = m.publish.mock.calls.length
    const response = await call(cmd, { path: ["gestures"], drag: "start", ticket: await reserve(cmd), sequence })
    expect(response.status).toBe(200)
    await vi.waitFor(
        () =>
            expect(
                m.publish.mock.calls
                    .slice(offset)
                    .some(([channels, event]) => event === "campaigns.tokens.preview" && channels.includes("private-campaigns-u-gm")),
            ).toBe(true),
        { interval: 5 },
    )
    return (await response.json()).data.drag
}
it("confirma a sessão separadamente do quadro inicial limitado após cancelamento em outra aba", async () => {
    await call(add())
    const cmd = { action: "move", targets: references((await read()).items), position, free: true }
    const path = ["gestures"]
    const drag = await begin(cmd)
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60)
    try {
        await call(cmd, { path, drag, sequence: 2, cancel: true })
        const member = m.publish.mock.calls.find(([, event]) => event === "campaigns.tokens.cancelled")![2].memberId
        clock.mockReturnValue(Date.now() + 40)
        const start = await call(cmd, { path, drag: "start", ticket: await reserve(cmd) })
        const { data } = await start.json()
        expect(data).toMatchObject({ drag: expect.any(String), accepted: false })
        expect(pendingPreview(id, 1, member)).toBeUndefined()
        clock.mockReturnValue(Date.now() + 50)
        await call(cmd, { path, drag: data.drag, sequence: 2 })
        expect(pendingPreview(id, 1, member)?.data.items[0].position).toEqual(position)
    } finally {
        clock.mockRestore()
    }
})
it("permite cancelar enquanto o aviso inicial ao mestre ainda aguarda o Pusher", async () => {
    await call(add())
    const cmd = { action: "move", targets: references((await read()).items), position, free: true }
    const path = ["gestures"]
    let release!: () => void
    const blocked = new Promise<void>((resolve) => {
        release = resolve
    })
    m.publish.mockResolvedValueOnce(undefined).mockReturnValueOnce(blocked)
    try {
        const started = call(cmd, { path, drag: "start", ticket: await reserve(cmd) }).then((r) => r.json())
        const ready = vi.fn()
        void started.then(ready)
        await vi.waitFor(() => expect(ready).toHaveBeenCalled(), { interval: 5 })
        const { data } = await started
        expect(data.accepted).toBe(true)
        await vi.waitFor(() => expect(m.publish.mock.results.some((r) => r.value === blocked)).toBe(true), { interval: 5 })
        const member = m.publish.mock.calls.find(([, event]) => event === "campaigns.tokens.preview")![2].memberId
        expect(pendingPreview(id, 1, member)).toBeDefined()
        await call(cmd, { path, drag: data.drag, sequence: 2, cancel: true })
        expect(pendingPreview(id, 1, member)).toBeUndefined()
        expect(m.publish.mock.calls.some(([, event]) => event === "campaigns.tokens.cancelled")).toBe(true)
    } finally {
        release()
    }
})
it.each([true,false])('troca apenas a imagem da biblioteca e conserva histórico; rascunho=%s',async draft=>{
 if(draft)await CampaignModel.updateOne({_id:id},{$unset:{table:1}})
 const keys=await Promise.all(['a','b'].map(async key=>String((await TokenAssets.create({campaignId:id,operation:oid(),mediaId:oid(),state:'ready',ratio:1,key,mime:'image/png'}))._id)))
 expect((await call(add({kind:'image',assetId:keys[0],name:'Selo'}),{draft})).status).toBe(200)
 const original=(await read(draft)).items[0],target=references([original])[0]
 expect((await call({action:'replaceImage',target,assetId:keys[1]},{draft,version:(await read(draft)).version})).status).toBe(200)
 const next=await read(draft);expect(next.items[0]).toMatchObject({id:original.id,position:original.position,size:original.size,framing:original.framing});expect(next.items[0].image).not.toBe(original.image)
 await TokenAssets.updateMany({campaignId:id},{updatedAt:new Date(0)},{timestamps:false});await collectOrphans(id,'gm');expect(m.remove).not.toHaveBeenCalled()
 expect((await call({action:'undo',operation:next.undo},{draft,version:next.version})).status).toBe(200)
 const undone=await read(draft)
 expect((await call({action:'redo',operation:undone.redo},{draft,version:undone.version})).status).toBe(200)
 const row=await Tokens.findOne({campaignId:id,id:original.id});expect(draft?row?.draft:row?.live).toMatchObject({assetId:keys[1]})
})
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
it("exclui dois tokens de uma vez e um único desfazer restaura ambos", async () => {
    await call(add())
    await call(add())
    const before = (await read()).items
    expect(before).toHaveLength(2)
    const targets = references(before).map((ref) => ({ ...ref, type: "token" }))
    expect((await publishEdit("group", { action: "delete", targets })).status).toBe(200)
    const gone = await read()
    expect(gone.items).toHaveLength(0)
    expect((await call({ action: "undo", operation: gone.undo })).status).toBe(200)
    expect((await read()).items.map((t) => t.id).sort()).toEqual(before.map((t) => t.id).sort())
})
async function read(draft = false): Promise<Board> {
    const r = await call(undefined, { draft })
    expect(r.status).toBe(200)
    return (await r.json()).data
}
const add = (origin: object = { kind: "npc", name: "Pet", npcId, sight: { ...normal, member: responsible } }) => ({
    action: "create",
    origin,
    position: point,
    free: false,
})
it("atualiza o carimbo de uma porta distante sem recalcular a percepção e invalida ao aproximá-la", async () => {
    await call(add({ kind: "npc", name: "Pet", npcId, sight: { ...normal, member: responsible, range: 3 } }))
    const graph = corridor()
    for (const v of graph.vertices) v.x += 1000
    await Barriers.create({ campaignId: id, sceneId, live: graph, stamp: "antes" })
    snapshotAccess.mockImplementation(async (userId: string) => ({ userId, allowed: true }))
    const scope = { id, sceneId, version: 1, accessVersion: 1 }
    const actor = (id: string) => ({ id, realUserId: id, viewAs: "none", sessionVersion: 1, expires: Date.now() + 60000 })
    const assembly = new Assembly(),
        boards: Board[] = []
    let receive: Parameters<typeof controller>[1], close: (() => void) | undefined
    const send = vi.fn((peer, packet) => {
        if (peer !== "2" || packet.type !== "perspective") return
        const batch = assembly.append(packet)
        if (batch) boards.push(batch.board)
    })
    vi.mocked(controller).mockImplementationOnce(async (_, onEvent, end) => {
        receive = onEvent
        const doc = new Doc()
        close = () => {
            end("scene")
            doc.destroy()
        }
        const grant = async (client: number) => ({ id: String(client), token: "", until: Date.now() + 30000, url: "", name: "" })
        return { send, revoke: vi.fn(), grant, close, doc, flush: async () => {} }
    })
    const calculate = vi.spyOn(perception, "perception")
    const playerCalls = () => calculate.mock.calls.filter((args) => args[4] === responsible)
    async function replace(stamp: string) {
        calculate.mockClear()
        const operation = crypto.randomUUID()
        receive({
            id: "1",
            type: "message",
            payload: JSON.stringify({ type: "command", kind: "barriers", operation, cmd: { action: "replace", stamp, graph } }),
        })
        await vi.waitFor(() => expect(send).toHaveBeenCalledWith("1", expect.objectContaining({ type: "ack", operation })))
        return boards.at(-1)!.barriers!
    }
    try {
        await admit(scope, actor("gm"), 1, false)
        await admit(scope, actor("p"), 2, true)
        for (const id of ["1", "2"]) receive!({ id, type: "join", payload: "" })
        await vi.waitFor(() => expect(boards[0]?.barriers?.stamp).toBe("antes"))
        expect(boards[0].vision?.empty).toBe(false)
        expect(playerCalls().length).toBeGreaterThan(0)
        graph.doors[0].open = true
        const far = await replace("antes")
        expect(far.stamp).not.toBe("antes")
        expect(far.stamp).toBe((await Barriers.findOne({ campaignId: id, sceneId }))!.stamp)
        expect(far.doors).toEqual([])
        expect(playerCalls()).toHaveLength(0)
        for (const v of graph.vertices) v.x -= 1000
        const near = await replace(far.stamp)
        expect(playerCalls()).toHaveLength(1)
        expect(near.doors).toMatchObject([{ open: true }])
    } finally {
        calculate.mockRestore()
        close?.()
    }
})
it("trocar o tipo da parede pela mesa refaz a visão de quem está parado, nos dois sentidos (DND-162)", async () => {
    await call(add())
    await call({ ...add({ kind: "npc", name: "Atrás da parede", npcId }), position: { x: 175, y: 35 } })
    const other = (await read()).items.find((t) => t.position.x === 175)!.id
    const graph = { ...corridor(), doors: [] }
    await Barriers.create({ campaignId: id, sceneId, live: graph, stamp: "comum" })
    snapshotAccess.mockImplementation(async (userId: string) => ({ userId, allowed: true }))
    const scope = { id, sceneId, version: 1, accessVersion: 1 }
    const actor = (id: string) => ({ id, realUserId: id, viewAs: "none", sessionVersion: 1, expires: Date.now() + 60000 })
    const assembly = new Assembly(),
        boards: Board[] = []
    let receive: Parameters<typeof controller>[1], close: (() => void) | undefined
    const send = vi.fn((peer, packet) => {
        if (peer !== "2" || packet.type !== "perspective") return
        const batch = assembly.append(packet)
        if (batch) boards.push(batch.board)
    })
    vi.mocked(controller).mockImplementationOnce(async (_, onEvent, end) => {
        receive = onEvent
        const doc = new Doc()
        close = () => {
            end("scene")
            doc.destroy()
        }
        const grant = async (client: number) => ({ id: String(client), token: "", until: Date.now() + 30000, url: "", name: "" })
        return { send, revoke: vi.fn(), grant, close, doc, flush: async () => {} }
    })
    const behind = () => boards.at(-1)!.items.some((t) => t.id === other)
    async function retype(seeThrough: boolean) {
        const operation = crypto.randomUUID()
        const walls = graph.walls.map((w) => ({ ...w, ...(seeThrough ? { seeThrough } : {}) }))
        const cmd = { action: "replace", stamp: boards.at(-1)!.barriers!.stamp, graph: { ...graph, walls } }
        receive({ id: "1", type: "message", payload: JSON.stringify({ type: "command", kind: "barriers", operation, cmd }) })
        await vi.waitFor(() => expect(send).toHaveBeenCalledWith("1", expect.objectContaining({ type: "ack", operation })))
    }
    try {
        await admit(scope, actor("gm"), 1, false)
        await admit(scope, actor("p"), 2, true)
        for (const id of ["1", "2"]) receive!({ id, type: "join", payload: "" })
        await vi.waitFor(() => expect(boards[0]?.barriers?.stamp).toBe("comum"))
        expect(behind()).toBe(false)
        await retype(true)
        expect(behind()).toBe(true)
        // É com `walls` que o navegador desenha a sombra; `voids` só barra o token.
        expect(boards.at(-1)!.vision).toMatchObject({ walls: [], voids: encodeWalls(resolveBlockingSegments(graph)) })
        await retype(false)
        expect(behind()).toBe(false)
        expect(boards.at(-1)!.vision).toMatchObject({ walls: encodeWalls(resolveBlockingSegments(graph)), voids: [] })
    } finally {
        close?.()
    }
})
it("separa delegação, autorização de visão, escuridão e reversão ambiental", async () => {
    await call(add({ kind: "npc", name: "Pet", npcId }))
    const targets = references((await read()).items)
    m.actor = "p"
    expect((await read()).items).toEqual([])
    expect((await call({ action: "move", targets, position, free: true })).status).toBe(409)
    const cmd = { action: "ambient", stamp: "", ambient: { ...daylight, level: "dark" } }
    expect((await publishEdit("vision", cmd)).status).toBe(403)
    m.actor = "gm"
    await call({ action: "edit", targets, patch: { sight: { ...normal, member: responsible } } })
    expect((await publishEdit("vision", cmd)).status).toBe(200)
    const { undo, barriers } = await read()
    m.actor = "p"
    expect((await read()).items).toEqual([])
    m.actor = "gm"
    expect((await call({ action: "undo", operation: undo, stamp: barriers!.stamp })).status).toBe(200)
    m.actor = "p"
    expect((await read()).items).toHaveLength(1)
})
it("preserva a preparação privada, duplica com outros ids, publica e remove a geometria", async () => {
    const graph = corridor(),
        draft = (body: object, version = 1) => offTable(id, () =>
            editDraft(
                new NextRequest("http://localhost/", {
                    method: "POST",
                    headers: { "X-Operation": crypto.randomUUID(), "X-Access-Version": "1", "If-Match": String(version) },
                    body: JSON.stringify(body),
                }),
                { params: Promise.resolve({ id, sceneId, path: ["commands"] }) },
            )),
        prepared = () => offTable(id, () => read(true))
    const command = { action: "replace", stamp: "", graph }
    m.actor = "p"
    expect((await draft(command)).status).toBe(403)
    m.actor = "gm"
    expect((await draft(command)).status).toBe(200)
    expect((await read()).barriers?.doors).toHaveLength(0)
    // A cena está na mesa: o editor mostra o que está em jogo, e o rascunho antigo não aparece nele.
    expect((await read(true)).barriers!.graph?.doors).toHaveLength(0)
    const b = (await prepared()).barriers!
    expect(b.graph?.doors[0].id).toBe(graph.doors[0].id)
    expect((await draft({ action: "undo", stamp: b.stamp, operation: b.undo }, 2)).status).toBe(200)
    const u = (await prepared()).barriers!
    expect(u.doors).toHaveLength(0)
    expect((await draft({ action: "redo", stamp: u.stamp, operation: u.redo }, 3)).status).toBe(200)
    expect((await sceneAction("duplicate", sceneId, 4)).status).toBe(201)
    const other = await Barriers.findOne({ campaignId: id, sceneId: { $ne: sceneId } })
    expect(other!.live.doors[0].id).not.toBe(graph.doors[0].id)
    expect((await sceneAction("delete", other!.sceneId, 1)).status).toBe(200)
    expect(await Barriers.countDocuments({ campaignId: id })).toBe(1)
    // Ativar o que já está na mesa não promove nada; só o pedido explícito aplica.
    expect((await sceneAction("activate", sceneId, 4)).status).toBe(200)
    expect((await read()).barriers?.doors).toHaveLength(0)
    expect((await sceneAction("apply", sceneId, 4)).status).toBe(200)
    expect((await read()).barriers?.doors[0].id).toBe(graph.doors[0].id)
})
it("protege portas secretas e recusa gestos antigos mesmo com NPC delegado", async () => {
    await call(add())
    const graph = corridor(false, true),
        op = crypto.randomUUID()
    const cmd = { action: "replace", stamp: "", graph }
    expect((await publishEdit("barriers", cmd, op)).status).toBe(200)
    expect((await publishEdit("barriers", cmd, op)).status).toBe(200)
    m.actor = "p"
    const board = await read(),
        stamp = board.barriers!.stamp,
        targets = references(board.items)
    expect(JSON.stringify(board)).not.toContain(graph.doors[0].id)
    const move = { action: "move", targets, position: { x: 175, y: 35 }, free: true, stamp }
    expect((await call(move)).status).toBe(409)
    expect((await publishEdit("barriers", { ...cmd, stamp })).status).toBe(403)
    m.actor = "gm"
    graph.doors[0].secret = false
    expect((await publishEdit("barriers", { ...cmd, stamp })).status).toBe(200)
    m.actor = "p"
    const b = (await read()).barriers!,
        door = b.doors[0]
    const open = { action: "operate", token: targets[0], door: door.id, revision: door.revision, stamp: b.stamp, open: true }
    expect((await publishEdit("barriers", open)).status).toBe(200)
    expect((await publishEdit("barriers", open)).status).toBe(409)
    expect((await call(move)).status).toBe(409)
    expect((await call({ ...move, stamp: (await read()).barriers!.stamp })).status).toBe(200)
})
it("projeta ao jogador quem alcança a porta e exclui o token com outra parede no caminho (DND-119)", async () => {
    const { roomScene } = await import("@/features/campaigns/server/realtime/vision-scene")
    // O token vê o centro da porta, mas o ponto mais próximo dela fica atrás de uma parede curta.
    await call({ ...add(), position: { x: 35, y: -35 }, free: true })
    const graph = corridor(),
        a = crypto.randomUUID(),
        b = crypto.randomUUID()
    graph.vertices.push({ id: a, x: 70, y: -30, revision: 0 }, { id: b, x: 70, y: -10, revision: 0 })
    graph.walls.push({ id: crypto.randomUUID(), a, b, revision: 0 })
    expect((await publishEdit("barriers", { action: "replace", stamp: "", graph })).status).toBe(200)
    m.actor = "p"
    let board = await read()
    const pet = references(board.items)[0],
        door = board.barriers!.doors[0]
    expect(door.id).toBe(graph.doors[0].id)
    expect(door.reach).toEqual([])
    // O servidor recusa o mesmo token: o menu e o operate concordam.
    const operate = { action: "operate", token: pet, door: door.id, revision: door.revision, stamp: board.barriers!.stamp, open: true }
    expect((await publishEdit("barriers", operate)).status).toBe(409)
    const session = await mongoose.startSession()
    try {
        const scene = await roomScene({ campaignId: id, sceneId }, initialGrid, 1, 1, 0, session)
        expect(scene(responsible, false).board.barriers!.doors[0].reach).toEqual([])
        expect(scene("", true).board.barriers!.doors[0]).not.toHaveProperty("reach")
    } finally {
        await session.endSession()
    }
    expect(JSON.stringify(board.barriers)).not.toContain(graph.walls[1].id)
    m.actor = "gm"
    const current = await read()
    const clear = { ...graph, walls: graph.walls.slice(0, 1), vertices: graph.vertices.slice(0, 2) }
    expect((await publishEdit("barriers", { action: "replace", stamp: current.barriers!.stamp, graph: clear })).status).toBe(200)
    m.actor = "p"
    board = await read()
    expect(board.barriers!.doors[0].reach).toEqual([pet.id])
    expect(
        (await publishEdit("barriers", { ...operate, revision: board.barriers!.doors[0].revision, stamp: board.barriers!.stamp })).status,
    ).toBe(200)
})
it("pede à sala para republicar e entrega a nova projeção ao alternar a operação pelos jogadores (DND-119)", async () => {
    const { commitTable } = await import("@/features/campaigns/server/table-commands")
    const { edit } = await import("@/features/campaigns/table/editor/schema")
    await call(add())
    const graph = corridor(),
        door = graph.doors[0].id
    expect((await publishEdit("barriers", { action: "replace", stamp: "", graph })).status).toBe(200)
    for (const enabled of [false, true]) {
        const stamp = (await read()).barriers!.stamp
        let scene: import("@/features/campaigns/server/realtime/vision-scene").RoomScene | undefined
        const headers = new Headers({ "If-Match": "1", "X-Access-Version": "1", "X-Operation": crypto.randomUUID() })
        const res = await commitTable(
            id,
            headers,
            { id: "gm", realUserId: "gm" },
            edit.parse({ kind: "barriers", cmd: { action: "replace", stamp, graph: { ...graph, enabled } } }),
            true,
            (value) => {
                scene = value
            },
        )
        // Sem `refreshBarriers` a sala confirma ao mestre e não refaz o quadro de quem está conectado.
        expect((await res.json()).data.refreshBarriers).toBe(true)
        expect(scene).toBeDefined()
        expect(scene!(responsible, false).board.barriers!.doors.map((d) => d.id)).toEqual(enabled ? [door] : [])
        expect(scene!("", true).board.barriers!.doors.map((d) => d.id)).toEqual([door])
    }
})
it("esconde as portas do jogador com a interação desligada sem mudar o bloqueio e registra a autoria (DND-119)", async () => {
    const { roomScene } = await import("@/features/campaigns/server/realtime/vision-scene")
    const { doorChange } = await import("@/features/campaigns/barriers/door-menu")
    await call(add())
    const graph = { ...corridor(), enabled: false },
        door = graph.doors[0].id
    expect((await publishEdit("barriers", { action: "replace", stamp: "", graph })).status).toBe(200)
    const acting = () => m.audit.mock.calls.filter(([a]) => a.entidade === "BarreiraCena").at(-1)![0].depois.acting
    expect(acting()).toBe("mestre")
    const gm = await read()
    expect(gm.barriers!.doors.map((d) => d.id)).toEqual([door])
    m.actor = "p"
    let board = await read()
    expect(board.barriers!.doors).toEqual([])
    expect(JSON.stringify(board)).not.toContain(door)
    const targets = references(board.items),
        token = { id: targets[0].id, revision: targets[0].revision }
    const operate = (stamp: string, revision = gm.barriers!.doors[0].revision) =>
        publishEdit("barriers", { action: "operate", token, door, revision, stamp, open: true })
    expect((await operate(board.barriers!.stamp)).status).toBe(409)
    expect((await Barriers.findOne({ campaignId: id }))!.live.doors[0].open).toBe(false)
    const move = () => ({ action: "move", targets, position: { x: 175, y: 35 }, free: true })
    expect((await call({ ...move(), stamp: board.barriers!.stamp })).status).toBe(409)
    const session = await mongoose.startSession()
    try {
        const scene = await roomScene({ campaignId: id, sceneId }, initialGrid, 1, 1, 0, session)
        expect(scene(responsible, false).board.barriers!.doors).toEqual([])
        expect(scene("", true).board.barriers!.doors.map((d) => d.id)).toEqual([door])
    } finally {
        await session.endSession()
    }
    m.actor = "gm"
    const locked = doorChange(gm.barriers!.graph!, door, "lock")
    expect((await publishEdit("barriers", { action: "replace", stamp: gm.barriers!.stamp, graph: locked, as: token.id })).status).toBe(200)
    expect(acting()).toBe("Pet")
    let current = await read()
    expect(current.barriers!.doors[0]).toMatchObject({ locked: true, open: false })
    expect((await call({ action: "undo", operation: current.undo, stamp: current.barriers!.stamp })).status).toBe(200)
    current = await read()
    expect(current.barriers!.doors[0].locked).toBe(false)
    const opened = doorChange(current.barriers!.graph!, door, "open")
    expect((await publishEdit("barriers", { action: "replace", stamp: current.barriers!.stamp, graph: opened })).status).toBe(200)
    m.actor = "p"
    board = await read()
    expect(board.barriers!.doors).toEqual([])
    expect((await call({ ...move(), stamp: board.barriers!.stamp })).status).toBe(200)
    m.actor = "gm"
    current = await read()
    const enabled = { ...doorChange(current.barriers!.graph!, door, "close"), enabled: true }
    expect((await publishEdit("barriers", { action: "replace", stamp: current.barriers!.stamp, graph: enabled })).status).toBe(200)
    m.actor = "p"
    board = await read()
    expect(board.barriers!.doors.map((d) => d.id)).toEqual([door])
    const moved = references(board.items)[0]
    const back = { action: "operate", token: moved, door, revision: board.barriers!.doors[0].revision, stamp: board.barriers!.stamp, open: true }
    expect((await publishEdit("barriers", back)).status).toBe(200)
    expect(acting()).toBe("Pet")
})
it("recupera por UUID o mesmo comando WebSocket atrasado depois do fechamento da porta", async () => {
    const { TableSession } = await import("@/features/campaigns/table/realtime/session")
    const { QueryClient } = await import("@tanstack/react-query")
    const { api } = await import("@/lib/api")
    const { commitTable } = await import("@/features/campaigns/server/table-commands")
    await call(add())
    const graph = corridor(true)
    await publishEdit("barriers", { action: "replace", stamp: "", graph })
    m.actor = "p"
    const before = await read()
    const move = {
        action: "move" as const,
        stamp: before.barriers!.stamp,
        position: { x: 175, y: 35 },
        free: true,
        path: [
            { x: 70, y: 0 },
            { x: 140, y: 0 },
        ],
        targets: references(before.items),
    }
    const client = new QueryClient()
    const room = new TableSession(
        { id, me: { userId: "p" }, accessVersion: 1 } as import("@/features/campaigns/types").Campaign,
        sceneId,
        1,
        client,
        vi.fn(),
    )
    const wire = vi.spyOn(room, "send").mockImplementation(() => {})
    const operation = crypto.randomUUID()
    room.ready = true
    room.begin(move)
    room.receive({ type: "reserved", requestId: room.gesture!.requestId, session: crypto.randomUUID() } as Parameters<
        typeof room.receive
    >[0])
    expect(wire).toHaveBeenCalledWith(expect.objectContaining({ type: "frame", value: move }))
    const pending = room.command("tokens", move, operation)
    const packet = JSON.parse(JSON.stringify(wire.mock.calls.at(-1)![0]))
    expect(packet).toMatchObject({ type: "command", kind: "tokens", cmd: move, operation })
    m.actor = "gm"
    graph.doors[0].open = false
    expect((await publishEdit("barriers", { action: "replace", stamp: before.barriers!.stamp, graph })).status).toBe(200)
    m.actor = "p"
    // A entrega do comando na sala ficou retida. A recusa não volta pelo socket.
    const headers = new Headers({ "X-Operation": packet.operation, "If-Match": "1", "X-Access-Version": "1" })
    await expect(
        commitTable(id, headers, { id: "p", realUserId: "p" }, { kind: packet.kind, cmd: packet.cmd }, true),
    ).rejects.toMatchObject({ status: 409 })
    const get = vi.spyOn(api, "get").mockImplementation(async (url) => {
        const operationId = url.split("/").at(-1)!
        const response = await operationResult(new NextRequest("http://localhost/"), { params: Promise.resolve({ id, operationId }) })
        return { data: await response.json() }
    })
    const post = vi.spyOn(api, "post").mockImplementation(async (url, body, config) => {
        const response = await tableTokens(
            new NextRequest(`http://localhost${url}`, {
                method: "POST",
                body: JSON.stringify(body),
                headers: config?.headers as HeadersInit,
            }),
            { params: Promise.resolve({ id, path: ["commands"] }) },
        )
        if (!response.ok) throw Object.assign(Error("Recusa"), { isAxiosError: true, response: { status: response.status } })
        return { data: await response.json() }
    })
    try {
        room.disconnect()
        await expect(pending).rejects.toMatchObject({ response: { status: 409 } })
        expect(get).toHaveBeenCalledWith(`${room.base}/operations/${operation}`, { headers: { "X-Sync-Reason": "fallback" } })
        expect(post).toHaveBeenCalledWith(
            `${room.base}/tokens/commands`,
            packet.cmd,
            expect.objectContaining({ headers: { "X-Operation": operation, "If-Match": 1, "X-Access-Version": 1, "X-Scene": sceneId, "X-Sync-Reason": "fallback" } }),
        )
        const board = await read()
        expect(board.items[0].position).toEqual(point)
        expect(board.barriers!.stamp).not.toBe(move.stamp)
        room.ready = true
        room.receive({ type: "board", board } as Parameters<typeof room.receive>[0])
        expect(client.getQueryData<Board>(room.key)?.items[0].position).toEqual(point)
    } finally {
        get.mockRestore()
        post.mockRestore()
        client.clear()
    }
})
it("recusa revisão vencida nos gestos legados e mantém o histórico do mestre", async () => {
    await call(add())
    const graph = corridor(true)
    await publishEdit("barriers", { action: "replace", stamp: "", graph })
    const before = await read(),
        stamp = before.barriers!.stamp
    graph.doors[0].open = false
    expect((await publishEdit("barriers", { action: "replace", stamp, graph })).status).toBe(200)
    m.actor = "p"
    const move = { action: "move", stamp, position: { x: 175, y: 35 }, free: true, targets: references(before.items) }
    expect((await call(move, { path: ["gestures"] })).status).toBe(409)
    expect((await publishEdit("tokens", move)).status).toBe(409)
    expect((await read()).items[0].position).toEqual(point)
    m.actor = "gm"
    const current = await read()
    expect((await call({ action: "undo", operation: current.undo, stamp: current.barriers!.stamp })).status).toBe(200)
    const next = await read()
    expect(next.barriers!.doors[0].open).toBe(true)
    expect((await call({ action: "redo", operation: next.redo, stamp: next.barriers!.stamp })).status).toBe(200)
    expect((await read()).barriers!.doors[0].open).toBe(false)
})
it("revalida percurso, grupos, desfazer e refazer contra a geometria publicada", async () => {
    await call(add())
    const graph = corridor()
    await publishEdit("barriers", { action: "replace", stamp: "", graph })
    m.actor = "p"
    const b = await read(),
        stamp = b.barriers!.stamp,
        targets = references(b.items)
    const move = { action: "move", targets, position: { x: 175, y: 35 }, free: true, stamp }
    expect(
        (
            await publishEdit("group", {
                action: "move",
                targets: targets.map((t) => ({ ...t, type: "token" })),
                delta: { x: 140, y: 0 },
                stamp,
            })
        ).status,
    ).toBe(409)
    expect(
        (
            await call({
                ...move,
                path: [
                    { x: 0, y: 150 },
                    { x: 140, y: 150 },
                ],
            })
        ).status,
    ).toBe(200)
    expect((await call({ action: "undo", operation: (await read()).undo, stamp })).status).toBe(200)
    expect((await read()).items[0].position).toEqual(point)
    expect((await call({ action: "redo", operation: (await read()).redo, stamp })).status).toBe(200)
    m.actor = "gm"
    expect((await call({ ...move, targets: references((await read()).items), position: point })).status).toBe(200)
})
it("recusa encurtar a soltura bloqueada para uma amostra fora dos limites do schema", async () => {
    await call(add())
    await publishEdit("barriers", { action: "replace", stamp: "", graph: corridor() })
    m.actor = "p"
    const b = await read()
    // A primeira amostra é válida contra as paredes, mas somada à origem passa de 1e8; a seguinte cruza a porta fechada.
    const response = await call({
        action: "move",
        targets: references(b.items),
        position: { x: 175, y: 35 },
        free: true,
        stamp: b.barriers!.stamp,
        path: [
            { x: 0, y: 1e8 },
            { x: 140, y: -1e8 },
        ],
    })
    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe(MOVE_BLOCKED)
    expect((await read()).items[0].position).toEqual(point)
})
it("a edição da névoa recusada conta uma vez em table.explore, mesmo reenviada (DND-201)", async () => {
    await call(add())
    collect()
    const writes = vi.spyOn(countedOutcomes(), "updateOne"),
        total = () => Object.values(outcomes("table.explore")).reduce((a, n) => a + n, 0),
        counted = async () => {
            await Promise.allSettled(writes.mock.results.map((r) => r.value))
            await new Promise(setImmediate)
            return total() - start
        },
        start = total()
    // A névoa manual está desligada nesta cena.
    const cmd = { action: "reveal", target: "shared", stamp: "antigo", revision: 0, shape: { kind: "brush", radius: 5, points: [{ x: 3, y: 3 }] } }
    try {
        const operation = crypto.randomUUID()
        for (let i = 0; i < 3; i++) expect((await publishEdit("exploration", cmd, operation)).status).toBe(409)
        expect(await counted()).toBe(1)
        expect((await publishEdit("exploration", cmd)).status).toBe(409)
        expect(await counted()).toBe(2)
        // A gravação da conta não responde: a recusa sai igual, sem esperar, e a amostra se perde em vez de repetir.
        const stuck = Promise.withResolvers<never>(),
            lost = crypto.randomUUID()
        writes.mockReturnValue(stuck.promise)
        for (let i = 0; i < 3; i++) expect((await publishEdit("exploration", cmd, lost)).status).toBe(409)
        expect(writes).toHaveBeenCalledTimes(7)
        stuck.reject(new Error("tempo esgotado"))
        expect(await counted()).toBe(2)
    } finally {
        writes.mockRestore()
        telemetry.configure({ enabled: false })
    }
})
it("a mesma recusa reenviada conta uma vez em table.move, e o conflito de carimbo continua à parte (DND-191)", async () => {
    await call(add())
    await publishEdit("barriers", { action: "replace", stamp: "", graph: corridor() })
    m.actor = "p"
    const b = await read(),
        moved = { action: "move", targets: references(b.items), position: { x: 175, y: 35 }, free: true, stamp: b.barriers!.stamp }
    collect()
    // A conta entra depois da resposta: espera todas as escritas dela.
    const writes = vi.spyOn(countedOutcomes(), "updateOne")
    const counted = async () => {
        await Promise.allSettled(writes.mock.results.map((r) => r.value))
        await new Promise(setImmediate)
        return Object.values(since()).reduce((a, n) => a + n, 0)
    }
    const start = outcomes("table.move")
    const since = (): Record<string, number> => Object.fromEntries(Object.entries(outcomes("table.move")).map(([k, n]) => [k, n - (start[k] ?? 0)]).filter(([, n]) => n))
    try {
        const operation = crypto.randomUUID()
        for (let i = 0; i < 3; i++) expect((await (await publishEdit("tokens", moved, operation)).json()).code).toBe(MOVE_BLOCKED)
        expect(await counted()).toBe(1)
        expect(writes).toHaveBeenCalledTimes(3)
        expect((await publishEdit("tokens", moved)).status).toBe(409)
        expect(await counted()).toBe(2)
        const stale = await publishEdit("tokens", { ...moved, stamp: "antigo" })
        expect([stale.status, (await stale.json()).code]).toEqual([409, undefined])
        expect(await counted()).toBe(3)
        // Encurtada até o último ponto livre, a soltura grava; repetida, não conta nem grava de novo.
        const short = { ...moved, path: [{ x: 20, y: 0 }, { x: 140, y: 0 }] },
            saved = crypto.randomUUID()
        for (let i = 0; i < 2; i++) expect((await publishEdit("tokens", short, saved)).status).toBe(200)
        expect(since().ok).toBe(1)
        expect((await read()).items[0].position).toEqual({ x: 55, y: 35 })
    } finally {
        writes.mockRestore()
        telemetry.configure({ enabled: false })
    }
})
it("a recusa por parede e os quadros da sala não esperam a escrita da coleta, nem quando ela falha (DND-191)", async () => {
    await call(add())
    await Barriers.create({ campaignId: id, sceneId, live: corridor(), stamp: "s" })
    snapshotAccess.mockImplementation(async (userId: string) => ({ userId, allowed: true }))
    const targets = references((await read()).items),
        scope = { id, sceneId, version: 1, accessVersion: 1 },
        actor = (id: string) => ({ id, realUserId: id, viewAs: "none", sessionVersion: 1, expires: Date.now() + 60000 }),
        send = vi.fn()
    let receive: Parameters<typeof controller>[1], close: (() => void) | undefined
    vi.mocked(controller).mockImplementationOnce(async (_, onEvent, end) => {
        receive = onEvent
        const doc = new Doc()
        close = () => {
            end("scene")
            doc.destroy()
        }
        const grant = async (client: number) => ({ id: String(client), token: "", until: Date.now() + 30000, url: "", name: "" })
        return { send, revoke: vi.fn(), grant, close, doc, flush: async () => {} }
    })
    const say = (id: string, m: object) => receive({ id, type: "message", payload: JSON.stringify(m) })
    const write = Promise.withResolvers<never>(),
        access = Promise.withResolvers<void>()
    const writes = vi.spyOn(countedOutcomes(), "updateOne").mockReturnValue(write.promise)
    collect()
    const total = () => Object.values(outcomes("table.move")).reduce((a, n) => a + n, 0),
        start = total()
    try {
        await admit(scope, actor("gm"), 1, false)
        await admit(scope, actor("p"), 2, true)
        for (const id of ["1", "2"]) receive!({ id, type: "join", payload: "" })
        await vi.waitFor(() => {
            for (const id of ["1", "2"]) expect(send).toHaveBeenCalledWith(id, expect.objectContaining({ type: "roster" }))
        })
        say("1", { type: "reserve", order: 1, requestId: crypto.randomUUID() })
        await vi.waitFor(() => expect(send).toHaveBeenCalledWith("1", expect.objectContaining({ type: "reserved" })))
        const { session } = send.mock.calls.find(([id, m]) => id === "1" && m.type === "reserved")![1]
        const operation = crypto.randomUUID(),
            held = vi.fn()
        // O comando para na conferência do acesso: a sala já segura os quadros e a recusa ainda não foi decidida.
        snapshotAccess.mockImplementation(async (userId: string) => {
            if (userId === "p") {
                held()
                await access.promise
            }
            return { userId, allowed: true }
        })
        say("2", { type: "command", kind: "tokens", operation, cmd: { action: "move", targets, position: { x: 175, y: 35 }, free: true, stamp: "s" } })
        await vi.waitFor(() => expect(held).toHaveBeenCalled())
        say("1", { type: "frame", session, sequence: 1, value: { action: "move", free: true, targets, position: { x: 40, y: 35 } } })
        await new Promise(setImmediate)
        expect(send).not.toHaveBeenCalledWith("2", expect.objectContaining({ type: "frame" }))
        expect(writes).not.toHaveBeenCalled()
        access.resolve()
        await vi.waitFor(() => expect(send).toHaveBeenCalledWith("2", { type: "refused", operation, code: MOVE_BLOCKED }))
        await vi.waitFor(() => expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "frame", session, sequence: 1 })))
        expect(writes).toHaveBeenCalledOnce()
        expect(total()).toBe(start)
        write.reject(new Error("tempo esgotado"))
        // Sem o banco, conta mesmo assim: melhor um desfecho a mais do que esconder a recusa.
        await vi.waitFor(() => expect(total()).toBe(start + 1))
        expect(send.mock.calls.filter(([, m]) => m.type === "refused")).toHaveLength(1)
    } finally {
        access.resolve()
        write.reject(new Error("fim"))
        writes.mockRestore()
        telemetry.configure({ enabled: false })
        close?.()
    }
})
function publishEdit(kind: string, cmd: object, operation = crypto.randomUUID()) {
    return editTable(
        new NextRequest("http://localhost/", {
            method: "POST",
            headers: { "If-Match": "1", "X-Access-Version": "1", "X-Operation": operation },
            body: JSON.stringify({ kind, cmd }),
        }),
        { params: Promise.resolve({ id }) },
    )
}
const area = newShape("measure", [point, position], { options: { ...initialOptions, mode: "radius", range: 6 } })!
it.each([true, false])("confere escritas posteriores no campo revertido (mesma cor: %s)", async (overlap) => {
    await call(add())
    m.actor = "p"
    const create = await publishEdit("drawings", { action: "create", shape: newShape("note", [point], { color: "#ffffff" }, "Nota") })
    const { item } = (await create.json()).data
    const edit = async (patch: object) => {
        const response = await publishEdit("drawings", {
            action: "edit",
            id: item.id,
            revision: item.revision,
            shape: { ...item.shape, ...patch },
        })
        expect(response.status).toBe(200)
        const data = (await response.json()).data
        Object.assign(item, data.item)
        return data.operation
    }
    const operation = await edit({ color: "#0000ff" })
    m.actor = "gm"
    if (overlap) {
        await edit({ color: "#ff0000" })
        await edit({ color: "#0000ff" })
    }
    await edit({ text: "Do mestre" })
    m.actor = "p"
    expect((await call({ action: "undo", operation })).status).toBe(overlap ? 409 : 200)
    expect((await Drawings.findById(item.id))!.shape).toMatchObject({ text: "Do mestre", color: overlap ? "#0000ff" : "#ffffff" })
    if (overlap) expect((await read()).undo).toBe(operation)
})
it("percorre cinco operações intercaladas, restaura autoria e recusa o topo errado", async () => {
    await call(add())
    const start = (await read()).items[0]
    const write = async (kind: string, cmd: object) => {
        const response = await publishEdit(kind, cmd)
        expect(response.status).toBe(200)
        return (await response.json()).data
    }
    const line = await write("drawings", { action: "create", shape: newShape("line", [point, position]) })
    const fixed = await write("drawings", { action: "create", shape: area })
    const move = await write("tokens", { action: "move", targets: references([start]), position, free: true })
    const change = await write("drawings", {
        action: "edit",
        id: fixed.item.id,
        revision: fixed.item.revision,
        shape: { ...area, color: "#abcdef" },
    })
    const targets = [
        { ...references((await read()).items)[0], type: "token" },
        { type: "drawing", id: fixed.item.id, revision: change.item.revision },
    ]
    // O nome congelado na criação sobrevive à edição e volta junto no desfazer.
    expect(fixed.item.authorName).toEqual(expect.any(String))
    expect(change.item.authorName).toBe(fixed.item.authorName)
    const remove = await write("group", { action: "delete", targets })
    expect((await read()).items).toHaveLength(0)
    expect((await call({ action: "undo", operation: line.operation })).status).toBe(409)
    const seq = [line, fixed, move, change, remove]
    for (const row of seq.toReversed()) {
        expect((await read()).undo).toBe(row.operation)
        await write("tokens", { action: "undo", operation: row.operation })
        if (row === remove)
            expect(await Drawings.findById(fixed.item.id)).toMatchObject({
                author: fixed.item.author,
                authorName: fixed.item.authorName,
                shape: { color: "#abcdef" },
            })
    }
    expect((await read()).items[0].position).toEqual(point)
    expect(await Drawings.countDocuments({ sceneId })).toBe(0)
    for (const row of seq) {
        expect((await read()).redo).toBe(row.operation)
        await write("tokens", { action: "redo", operation: row.operation })
    }
    expect((await read()).items).toHaveLength(0)
    await write("tokens", { action: "undo", operation: remove.operation })
    await write("drawings", { action: "clear", revision: (await Scenes.findById(sceneId))!.drawingRevision, all: true })
    expect((await read()).redo).toBeUndefined()
    await write("tokens", { action: "undo", operation: (await read()).undo })
    expect(await Drawings.countDocuments({ sceneId })).toBe(2)
})
it("recusa grupo parcialmente autorizado e reenvio divergente; cola com o mesmo NPC e uma auditoria", async () => {
    await call(add())
    const token = (await read()).items[0]
    const result = (await (await publishEdit("drawings", { action: "create", shape: area })).json()).data
    const targets = [{ ...references([token])[0], type: "token" }, ...result.created]
    const cmd = { action: "paste", targets, delta: { x: 80, y: 100 } },
        op = crypto.randomUUID()
    m.actor = "p"
    for (const action of ["delete", "duplicate"]) expect((await publishEdit("group", { action, targets })).status).toBe(403)
    expect((await publishEdit("group", { ...cmd, action: "move" })).status).toBe(403)
    expect((await read()).items[0].position).toEqual(point)
    m.actor = "gm"
    m.audit.mockClear()
    for (let i = 0; i < 2; i++) expect((await publishEdit("group", cmd, op)).status).toBe(200)
    expect((await publishEdit("group", { ...cmd, delta: point }, op)).status).toBe(409)
    expect(m.audit).toHaveBeenCalledOnce()
    expect(await Tokens.countDocuments({ sceneId, "live.npcId": npcId })).toBe(2)
    expect(await Changes.countDocuments({ operation: op })).toBe(2)
    expect(await TableOps.countDocuments({ operation: op })).toBe(1)
    expect(await Drawings.countDocuments({ sceneId })).toBe(2)
    const copy = (await (await sceneAction("duplicate", sceneId, 1)).json()).data.id
    expect((await sceneAction("activate", copy, 1)).status).toBe(200)
    expect(await Changes.countDocuments({ sceneId })).toBe(0)
})
it("filtra lista, gestos mistos e imagem; revalida controle de movimento sem leitura", async () => {
    expect((await call(add())).status).toBe(200)
    await call(add(pseudo))
    const targets = references((await read()).items),
        cmd = { action: "move", targets, position, free: true }
    await begin(cmd)
    const events = m.publish.mock.calls.filter(([channels]) => channels.includes("private-campaigns-u-p"))
    expect(JSON.stringify(events)).not.toContain(targets[0].id)
    expect(JSON.stringify(events)).not.toContain("position")
    expect(JSON.stringify(events)).not.toContain(targets[1].id)
    m.actor = "p"
    const path = ["gestures", events.at(-1)![2].memberId]
    expect((await (await call(undefined, { path })).json()).data.items).toEqual([{ ...targets[0], position }])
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
it("recusa desfazer A → B depois que o mestre moveu B → C → B", async () => {
    await call(add())
    const move = async (to: typeof position) => {
        const targets = references((await read()).items)
        expect((await call({ action: "move", targets, position: to, free: true })).status).toBe(200)
    }
    m.actor = "p"
    await move(position)
    const operation = (await read()).undo
    m.actor = "gm"
    await move({ x: position.x + 100, y: position.y })
    await move(position)
    m.actor = "p"
    expect((await call({ action: "undo", operation })).status).toBe(409)
    const board = await read()
    expect(board.items[0].position).toEqual(position)
    expect(board.undo).toBe(operation)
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
it("grava tamanho e posição da alça numa entrada só do histórico e recusa reposicionar token bloqueado", async () => {
    expect((await call(add())).status).toBe(200)
    const b = await read(),
        patch = { size: { width: 2, height: 2 }, position: { x: 70, y: 70 } }
    expect((await call({ action: "edit", targets: references(b.items), patch })).status).toBe(200)
    const resized = await read()
    expect(resized.items[0]).toMatchObject(patch)
    expect((await call({ action: "undo", operation: resized.undo })).status).toBe(200)
    const undone = await read()
    expect(undone.items[0]).toMatchObject({ size: b.items[0].size, position: point })
    expect(undone.undo).toBe(b.undo)
    expect((await call({ action: "redo", operation: undone.redo })).status).toBe(200)
    const redone = await read()
    expect(redone.items[0]).toMatchObject(patch)
    expect((await call({ action: "edit", targets: references(redone.items), patch: { locked: true } })).status).toBe(200)
    const locked = await read()
    expect((await call({ action: "edit", targets: references(locked.items), patch: { position: { x: 140, y: 70 } } })).status).toBe(403)
    expect((await call({ action: "edit", targets: references(locked.items), patch: { size: { width: 3, height: 3 } } })).status).toBe(200)
    expect((await read()).items[0]).toMatchObject({ position: patch.position, size: { width: 3, height: 3 } })
})
it("mantém preparação isolada, copia com outro id e remove somente os tokens da cena excluída", async () => {
    expect((await offTable(id, () => call(add(), { draft: true }))).status).toBe(200)
    expect((await read()).items).toEqual([])
    const original = (await offTable(id, () => read(true))).items[0]
    const copy = (await (await sceneAction("duplicate")).json()).data.id
    const clone = await Tokens.findOne({ campaignId: id, sceneId: copy })
    expect(clone?.live).toMatchObject({ npcId })
    expect(clone?.id).not.toBe(original.id)
    expect((await sceneAction("apply")).status).toBe(200)
    expect((await sceneAction("delete", copy, 1)).ok).toBe(true)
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
it("entrega a imagem do token fora da visão só enquanto um arraste o revela, e nunca a de um token oculto", async () => {
    await call(add({ kind: "npc", name: "Pet", npcId }))
    const [token] = (await read()).items,
        scope = { campaignId: id, sceneId }
    m.get.mockImplementation(async () => ({ body: new Response("png").body, contentType: "image/png" }))
    m.actor = "p"
    const status = async () => (await call(undefined, { path: [token.id, "image"] })).status
    expect((await read()).items).toEqual([])
    expect(await status()).toBe(404)
    reveal(scope, oid(), [token.id])
    expect(await status()).toBe(404)
    reveal(scope, responsible, [token.id])
    expect(await status()).toBe(200)
    await Tokens.updateOne({ ...scope, id: token.id }, { "live.hidden": true })
    expect(await status()).toBe(404)
    await Tokens.updateOne({ ...scope, id: token.id }, { "live.hidden": false })
    reveal(scope, responsible, [])
    expect(await status()).toBe(404)
})
it("não aceita publicar uma posição conflitante e permite manter a versão da mesa", async () => {
    await call(add())
    const targets = references((await read()).items),
        cmd = { action: "move", targets, position, free: true }
    expect((await offTable(id, () => call(cmd, { draft: true }))).status).toBe(200)
    expect((await call({ ...cmd, position: { x: 200, y: 300 } })).status).toBe(200)
    const before = await read()
    expect((await sceneAction("apply")).status).toBe(409)
    expect(await read()).toEqual(before)
    expect((await offTable(id, () => read(true))).conflicts).toEqual([targets[0].id])
    expect((await sceneAction("discard-pending")).status).toBe(200)
    expect(await Tokens.exists({ campaignId: id, draft: { $exists: true } })).toBeNull()
    expect((await read(true)).items[0].position.x).toBe(200)
})
it("omite o aviso de prévia no canal de quem não vê a posição de destino", async () => {
    await call(add())
    const targets = references((await read()).items)
    m.publish.mockClear()
    await begin({ action: "move", targets, position: { x: 50000, y: 50000 }, free: true })
    const calls = m.publish.mock.calls.filter(([, event]) => event === "campaigns.tokens.preview")
    expect(calls.map(([channels]) => channels)).toEqual([["private-campaigns-u-gm"]])
    expect(calls[0][2]).not.toHaveProperty("items")
})
it.each(["remoção", "ocultação"])("revalida a entrega após %s durante a publicação", async (reason) => {
    await call(add())
    const targets = references((await read()).items)
    m.publish.mockImplementationOnce(async () => {
        if (reason === "remoção") {
            await MemberModel.updateOne({ campaignId: id, userId: "p" }, { status: "removed" })
            await CampaignModel.updateOne({ _id: id }, { $inc: { accessVersion: 1 } })
        } else await call({ action: "edit", targets, patch: { hidden: true } })
    })
    const cmd = { action: "move", targets, position, free: true }
    await begin(cmd)
    const signal = m.publish.mock.calls.find(([, event]) => event === "campaigns.tokens.preview")![2]
    expect(signal).not.toHaveProperty("items")
    m.actor = "p"
    const response = await call(undefined, { path: ["gestures", signal.memberId] })
    expect(response.status).toBe(reason === "remoção" ? 404 : 200)
    expect(await response.text()).not.toContain(targets[0].id)
})
it.each(["perfil", "identidade"])("revalida %s no fim da leitura de um quadro", async (reason) => {
    await call(add())
    const targets = references((await read()).items)
    const cmd = { action: "move", targets, position, free: true }
    await begin(cmd)
    const signal = m.publish.mock.calls.find(([, event]) => event === "campaigns.tokens.preview")![2]
    m.actor = "p"
    permission.mockClear().mockResolvedValueOnce({ id: "p" })
    if (reason === "perfil") permission.mockRejectedValueOnce(new DomainError(403, "Acesso negado"))
    else permission.mockResolvedValueOnce({ id: "gm" })
    const response = await call(undefined, { path: ["gestures", signal.memberId] })
    expect(permission.mock.calls).toEqual([["campaigns.play"], ["campaigns.play"]])
    expect(response.status).toBe(reason === "perfil" ? 403 : 404)
    expect(await response.text()).not.toContain(targets[0].id)
})
it.each(["ocultação", "revogação"])("bloqueia %s concorrente durante a revalidação da entrega", async (reason) => {
    await call(add())
    const targets = references((await read()).items)
    const cmd = { action: "move", targets, position, free: true }
    await begin(cmd)
    const signal = m.publish.mock.calls.find(([, event]) => event === "campaigns.tokens.preview")![2]
    m.actor = "p"
    let hiddenStatus: number | undefined
    if (reason === "ocultação")
        permission.mockResolvedValueOnce({ id: "p" }).mockImplementationOnce(async () => {
            m.actor = "gm"
            hiddenStatus = (await call({ action: "edit", targets, patch: { hidden: true } })).status
            m.actor = "p"
            return { id: "p" }
        })
    else snapshotAccess.mockResolvedValueOnce({ userId: "p", allowed: false })
    const response = await call(undefined, { path: ["gestures", signal.memberId] })
    if (reason === "ocultação") expect(hiddenStatus).toBe(200)
    expect(response.status).toBe(reason === "ocultação" ? 200 : 403)
    const body = await response.json()
    expect(body.data ?? null).toBeNull()
    expect(JSON.stringify(body)).not.toContain(targets[0].id)
})
it("relê a revisão após o snapshot mesmo quando o quadro continua pendente no processo", async () => {
    await call(add())
    const cmd = { action: "move", targets: references((await read()).items), position, free: true }
    await begin(cmd)
    const signal = m.publish.mock.calls.find(([, event]) => event === "campaigns.tokens.preview")![2]
    m.actor = "p"
    snapshotAccess.mockImplementationOnce(async (_user, _marker, session: mongoose.ClientSession) => {
        await CampaignModel.findById(id).session(session)
        await CampaignModel.updateOne({ _id: id }, { $inc: { revision: 1 } })
        return { userId: "p", allowed: true }
    })
    const response = await call(undefined, { path: ["gestures", signal.memberId] })
    expect(pendingPreview(id, 1, signal.memberId)).toBeDefined()
    expect((await response.json()).data).toBeNull()
})
it("descarta a prévia quando aplicar as diferenças oculta o token após a primeira leitura do snapshot", async () => {
    await call(add())
    const targets = references((await read()).items)
    expect((await offTable(id, () => call({ action: "edit", targets, patch: { hidden: true } }, { draft: true }))).status).toBe(200)
    const cmd = { action: "move", targets, position, free: true }
    await begin(cmd)
    const signal = m.publish.mock.calls.find(([, event]) => event === "campaigns.tokens.preview")![2]
    m.actor = "p"
    const versions: number[] = []
    snapshotAccess.mockImplementationOnce(async (_user, _marker, session: mongoose.ClientSession) => {
        const version = async () => (await CampaignModel.findById(id).session(session))!.table!.version
        versions.push(await version())
        m.actor = "gm"
        const published = await sceneAction("apply")
        m.actor = "p"
        versions.push((await published.json()).data.version, await version())
        return { userId: "p", allowed: true }
    })
    const response = await call(undefined, { path: ["gestures", signal.memberId] })
    expect(versions).toEqual([1, 1, 1])
    expect(response.status).toBe(200)
    expect((await response.json()).data).toBeNull()
    expect(pendingPreview(id, 1, signal.memberId)).toBeUndefined()
    expect((await read()).items).toHaveLength(0)
})
it("limita reservas, libera timers e rejeita a reserva antiga mesmo após expirar a sessão", () => {
    const data = { campaignId: id, memberId: "m", sceneId, version: 1, sequence: 1, at: Date.now(), kind: "move", items: [] }
    vi.useFakeTimers()
    try {
        const first = reserveDrag(data)!
        const second = reserveDrag(data)!
        expect(startDrag(data, second)).toBeTruthy()
        expect(vi.getTimerCount()).toBe(1)
        vi.advanceTimersByTime(GESTURE_TTL + 1)
        expect(vi.getTimerCount()).toBe(0)
        expect(startDrag(data, first)).toBeNull()
        expect(startDrag(data, second)).toBeNull()
        for (let i = 0; i < 4096; i++) reserveDrag(data)
        expect(reserveDrag(data)).toBeNull()
        clearTokenGestures(id)
        expect(vi.getTimerCount()).toBe(0)
        expect(reserveDrag(data)).toBeTruthy()
    } finally {
        clearTokenGestures(id)
        vi.useRealTimers()
    }
})
it("libera a sessão, a prévia e a reserva pendente ao arquivar a campanha", async () => {
    await call(add())
    const cmd = { action: "move", targets: references((await read()).items), position, free: true }
    await begin(cmd)
    const signal = m.publish.mock.calls.find(([, event]) => event === "campaigns.tokens.preview")![2]
    const ticket = await reserve(cmd)
    const frame = pendingPreview(id, 1, signal.memberId)!.data
    await archiveCampaign(id, "gm")
    expect(pendingPreview(id, 1, signal.memberId)).toBeUndefined()
    expect(startDrag(frame, ticket)).toBeNull()
})
it("troca de dispositivo com relógio dez minutos atrás sem aceitar abertura anterior atrasada", async () => {
    await call(add())
    const cmd = { action: "move", targets: references((await read()).items), position, free: true }
    const path = ["gestures"]
    const ticket = await reserve(cmd)
    const ahead = Date.now() + 600000
    const drag = await begin(cmd, ahead)
    const signal = m.publish.mock.calls.find(([, event]) => event === "campaigns.tokens.preview")![2]
    const observe = async () => (await (await call(undefined, { path: ["gestures", signal.memberId] })).json()).data
    expect((await (await call(cmd, { path, drag: "start", ticket, sequence: ahead - 1 })).json()).data.drag).toBeNull()
    expect((await observe()).sequence).toBe(signal.sequence)
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 70)
    try {
        await call(cmd, { path, drag, sequence: ahead + 1 })
        const second = (await observe()).sequence
        expect(second).toBeGreaterThan(signal.sequence)
        clock.mockReturnValue(Date.now() + GESTURE_TTL + 1)
        expect((await (await call(cmd, { path, drag: "start", ticket, sequence: ahead - 1 })).json()).data.drag).toBeNull()
        expect((await (await call(cmd, { path, drag, sequence: ahead + 2 })).json()).data).toEqual({ synced: false, rejected: "expired" })
        await begin(cmd, Date.now())
        expect((await observe()).sequence).toBeGreaterThan(second)
    } finally {
        clock.mockRestore()
    }
})
it("não reabre o arrasto cancelado após o TTL para quem acabou de entrar", async () => {
    await call(add())
    const cmd = { action: "move", targets: references((await read()).items), position, free: true }
    const path = ["gestures"],
        ticket = await reserve(cmd),
        drag = await begin(cmd)
    m.publish.mockClear()
    await call(cmd, { path, drag, sequence: 2, cancel: true })
    const signal = m.publish.mock.calls.find(([, event]) => event === "campaigns.tokens.cancelled")![2]
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + GESTURE_TTL + 10)
    try {
        expect((await call(cmd, { path, drag, sequence: 1 })).ok).toBe(true)
        expect(m.publish.mock.calls.some(([, event]) => event === "campaigns.tokens.preview")).toBe(false)
        m.actor = "p"
        const readPath = ["gestures", signal.memberId]
        expect((await (await call(undefined, { path: readPath })).json()).data).toBeNull()
        m.actor = "gm"
        expect((await (await call(cmd, { path, drag: "start", ticket, sequence: 1 })).json()).data.drag).toBeNull()
        await begin(cmd, 3)
        m.actor = "p"
        expect((await (await call(undefined, { path: readPath })).json()).data.sequence).toBeGreaterThan(signal.sequence)
    } finally {
        clock.mockRestore()
    }
})
it.each([true, false])("encerra o gesto mesmo com cancelamento primeiro: %s", async (first) => {
    await call(add())
    const targets = references((await read()).items)
    const cmd = { action: "move", targets, position, free: true },
        drag = await begin(cmd)
    m.publish.mockClear()
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 70)
    try {
        for (const cancel of [first, !first]) await call(cmd, { path: ["gestures"], drag, cancel, sequence: cancel ? 3 : 2 })
    } finally {
        clock.mockRestore()
    }
    const signal = m.publish.mock.calls.find(([, event]) => event === "campaigns.tokens.cancelled")![2]
    expect(signal.sequence).toBeGreaterThan(0)
    expect(m.publish.mock.calls.some(([, event]) => event === "campaigns.tokens.preview")).toBe(!first)
    expect((await (await call(undefined, { path: ["gestures", signal.memberId] })).json()).data).toBeNull()
})
it("troca vizinhos sobrepostos após mudar de camada e resolve empates antigos", async () => {
    await call(add())
    await call(add())
    const [a, b] = (await read()).items
    async function edit(id: string, layer: string) {
        const targets = references((await read()).items.filter((t) => t.id === id))
        expect((await call({ action: "edit", targets, patch: { layer } })).ok).toBe(true)
    }
    await edit(b.id, "objects")
    await edit(b.id, "creatures")
    expect((await read()).items[1].order).toBeGreaterThan(Math.max(a.order, b.order))
    await Tokens.updateMany({ campaignId: id }, { "live.order": 0 })
    const [first, second] = references((await read()).items)
    expect((await call({ action: "order", target: first, direction: "up" })).ok).toBe(true)
    expect((await read()).items.map((t) => t.id)).toEqual([second.id, first.id])
})
