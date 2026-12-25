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
import { COVER, LIT, playerLight } from "@/features/campaigns/vision/player-light"
import { daylight, normal } from "@/features/campaigns/vision/schema"
import type { RoomScene } from "@/features/campaigns/server/realtime/vision-scene"
import { commitTable } from "@/features/campaigns/server/table-commands"
import { edit } from "@/features/campaigns/table/editor/schema"
import { references, type Board } from "@/features/campaigns/tokens/schema"
import type { Draft } from "@/features/campaigns/battlemaps/schema"
import { spatialIndex } from "@/features/campaigns/barriers/collision"
import { projectPointToSegment, resolveBlockingSegments, wallsOf } from "@/features/campaigns/barriers/geometry"
import sharp from "sharp"
import { append } from "@/features/campaigns/battlemaps/geometry"
import { surveyTerrain } from "@/features/campaigns/cast/distribution/spots"

// DND-117: do battlemap salvo at\u00e9 o jogador na mesa ativa, pelos dois caminhos (biblioteca de cenas e Aplicar \u00e0 cena).
const m = vi.hoisted(() => ({ actor: "gm", files: new Map<string, Buffer>(), generate: vi.fn(), image: vi.fn() }))
vi.mock("@/features/auth/server/actor", () => ({
    requirePermissionActor: async () => ({ id: m.actor, realUserId: m.actor, permissions: ["*"] }),
}))
vi.mock("@/features/auth/auth-options", () => ({ currentSessionVersion: async () => 1 }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: vi.fn() }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: vi.fn() }))
vi.mock("@/features/hocuspocus/server/controller", () => ({ controller: vi.fn() }))
vi.mock("@/features/perfix/server/access", () => ({
    requireAccess: async () => ({ userId: m.actor }),
    resolveAccess: async (userId: string) => ({ userId, allowed: true }),
    requirePermissions: vi.fn(),
}))
vi.mock("@/features/campaigns/server/table-realtime", () => ({ authorizedUsers: async () => ["gm", "p"], floorUsers: async () => ["gm", "p"], notifyScenes: vi.fn() }))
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

const TWO_ROOMS = {
    floors: [
        { shape: "rect", x: 0, y: 0, w: 4, h: 8, name: "Sala A", group: "a" },
        { shape: "rect", x: 4, y: 0, w: 4, h: 8, name: "Sala B", group: "b" },
    ],
    accesses: [
        { kind: "door", x: 4, y: 4, width: 2 },
        { kind: "mouth", x: 2, y: 0, width: 2 },
    ],
    lights: [],
}
let answer: object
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
})
beforeEach(async () => {
    m.actor = "gm"
    answer = TWO_ROOMS
    m.generate.mockReset().mockImplementation(async ({ dispatch, messages }) => {
        await dispatch()
        return {
            text: JSON.stringify(
                messages
                    ? { grid: false, walls: [] }
                    : answer,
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
/** `touch`: o que o mestre desenha na revisão. */
async function savedMap(setup: object = {}, touch = (graph: Draft["current"]["graph"]) => graph) {
    const settings = { name: "Duas salas", description: "Duas salas ligadas por uma porta", style: "", columns: 8, rows: 8, unit: "m", distance: 1.5, ...setup }
    let d = await stage(await data(battlemap("", settings)), "plan")
    d = await stage(await update(d, "approve"), "image")
    d = await stage(d, "review")
    d = await update(d, "edit", { graph: touch(structuredClone(d.current.graph)), lights: d.current.lights, resolved: d.current.issues.map((i) => i.key) })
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
/** Comando da mesa pelo caminho da sala conectada: `commitTable` ao vivo, capturando a projeção que a sala recebe. */
async function commit(cmd: object) {
    let scene: RoomScene | undefined
    const headers = new Headers({ "If-Match": String(await tableVersion()), "X-Access-Version": "1", "X-Operation": crypto.randomUUID() })
    await commitTable(id, headers, { id: m.actor, realUserId: m.actor }, edit.parse({ kind: "barriers", cmd }), true, (value) => {
        scene = value
    })
    expect(scene).toBeDefined()
    return scene!(responsible, false)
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
    // Com "Permitir que jogadores abram…" desligada, o jogador não recebe a porta (DND-119).
    expect(view.enabled).toBe(false)
    expect(view.doors).toHaveLength(0)
    const targets = references(board.items)
    const move = { action: "move", targets, position: { x: x + 70, y }, free: true, stamp: view.stamp }
    const blocked = await tokens(sceneId, move)
    expect(blocked.status).toBe(409)
    expect((await blocked.json()).code).toBe(MOVE_BLOCKED)
    // Soltura contra a porta com trecho já percorrido: grava no último ponto válido em vez de voltar à origem.
    const stopped = await tokens(sceneId, { ...move, path: [{ x: 20, y: 0 }] })
    expect(stopped.status).toBe(200)
    const halted: Board = (await (await tokens(sceneId)).json()).data
    expect(halted.items[0].position.x).toBeCloseTo(x - 50)
    m.actor = "gm"
    const master = ((await (await tokens(sceneId)).json()).data as Board).barriers!
    expect(master.doors).toHaveLength(1)
    m.actor = "p"
    const open = { action: "operate", token: references(halted.items)[0], door: master.doors[0].id, revision: master.doors[0].revision, stamp: view.stamp, open: true }
    // A porta aprovada chega fechada e só o mestre libera a operação pelos jogadores ("Permitir que jogadores abram…").
    expect((await operate(open)).status).toBe(409)
    m.actor = "gm"
    // Projeção que a sala recebe do commit do mestre: porta ainda fechada, segunda sala oculta ao jogador.
    const closed = await commit({ action: "replace", stamp: master.stamp, graph: { ...master.graph!, enabled: true } })
    expect(closed.board.barriers).not.toHaveProperty("graph")
    expect(closed.board.barriers).not.toHaveProperty("pending")
    expect(closed.board.barriers!.doors).toHaveLength(1)
    expect(closed.board.barriers!.doors[0].open).toBe(false)
    expect(closed.board.items.map((t) => t.id)).toEqual(targets.map((t) => t.id))
    expect(closed.perspective.sees({ x: x - 140, y })).toBe(true)
    expect(closed.perspective.sees({ x: x + 140, y })).toBe(false)
    m.actor = "p"
    const allowed = ((await (await tokens(sceneId)).json()).data as Board).barriers!
    expect(closed.board.barriers!.stamp).toBe(allowed.stamp)
    // Projeção que a sala recebe do commit do jogador que abre a porta: a segunda sala aparece.
    const opened = await commit({ ...open, stamp: allowed.stamp, revision: allowed.doors[0].revision })
    expect(opened.board.barriers!.doors[0].open).toBe(true)
    expect(opened.board.barriers!.stamp).not.toBe(allowed.stamp)
    expect(opened.perspective.sees({ x: x + 140, y })).toBe(true)
    const after: Board = (await (await tokens(sceneId)).json()).data
    const moved = await tokens(sceneId, { ...move, position: { x: x + 70, y }, targets: references(after.items), stamp: after.barriers!.stamp })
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

// DND-158: as duas cenas de aceite, da resposta da IA ao token na mesa.
const P = (...points: [number, number][]) => points.map(([x, y]) => ({ x, y }))
const cell = (x: number, y: number) => ({ x: x * 70, y: y * 70 })
/** Câmara quase quadrada, escada ao sul, dois nichos a oeste e dois a leste com um globo em cada, e a barreira fechada em volta do altar. */
const NICHES = [[2.2, 3.5], [2.2, 8.5], [12.8, 3.5], [12.8, 8.5]] as const
const SANCTUARY = {
    floors: [
        { shape: "rect", name: "Santuário", group: "s", x: 2.5, y: 1.2, w: 10, h: 9.6 },
        { shape: "tunnel", name: "Corredor sul", group: "s", width: 2, points: P([7.5, 10.5], [7.5, 14.5]) },
        ...NICHES.map(([x, y], i) => ({ shape: "ellipse", name: `Nicho ${i + 1}`, group: "s", x, y, rx: 1.5, ry: 1.5 })),
    ],
    accesses: [{ kind: "stairs", x: 7.5, y: 13.5 }],
    features: [
        { shape: "ellipse", name: "Círculo rúnico", kind: "rune", x: 7.5, y: 6, rx: 2.8, ry: 2.8 },
        ...NICHES.map(([x, y], i) => ({ shape: "ellipse", name: `Globo ${i + 1}`, kind: "object", x, y, rx: 0.3, ry: 0.3 })),
    ],
    barriers: [{ shape: "ellipse", name: "Barreira", blocks: true, x: 7.5, y: 6, rx: 2.3, ry: 2.3 }],
    lights: NICHES.map(([x, y], i) => ({ x, y, range: 4, description: `Globo ${i + 1}` })),
}
/** Uma boca a oeste e outra a leste, câmara com reentrância e pilar, e um túnel sinuoso que se bifurca. */
const CAVE = {
    floors: [
        { shape: "polygon", name: "Câmara", group: "g", natural: true, curve: true, points: P([0, 7], [4, 3], [9, 4], [10, 8], [8, 11], [6, 9.5], [3, 12], [0, 11]) },
        { shape: "tunnel", name: "Túnel", group: "g", natural: true, curve: true, width: 2, points: P([9, 7], [12, 7], [14, 10], [18, 11], [20, 11]) },
        { shape: "tunnel", name: "Ramo", group: "g", natural: true, width: 2, points: P([12, 7], [15, 3], [18, 3]) },
    ],
    accesses: [{ kind: "mouth", x: 0, y: 9, width: 2 }, { kind: "mouth", x: 20, y: 11, width: 2 }],
    solids: [{ shape: "ellipse", name: "Coluna", kind: "pillar", x: 5, y: 7, rx: 0.7, ry: 0.7 }],
}
const MOUTHS = [[0, 9], [20, 11]] as const
/** Distância, em células, entre o meio de uma boca e a parede mais próxima. */
const clearance = (graph: Draft["current"]["graph"], [x, y]: readonly [number, number]) => Math.min(...[...wallsOf(graph).values()].map((s) => projectPointToSegment(cell(x, y), s).distance)) / 70
const [FLOOR, GLOBE] = [[0xc4, 0xbb, 0xa6], [0x8a, 0x5a, 0x2b]] as const
/** A arte guardada da versão salva do mapa, a que o mestre recebe: diz se um ponto da grade tem a cor dada. O WebP muda a cor um pouco. */
async function painted(d: Draft) {
    const { assetId } = await MapVersions.findById(d.versionId).orFail(),
        { storageKey } = await MapAssets.findById(assetId).orFail()
    const { data: pixels, info } = await sharp(m.files.get(storageKey)!).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    expect([info.width, info.height]).toEqual([d.width, d.height])
    return (x: number, y: number, color: readonly number[] = FLOOR) => {
        const [left, top] = [Math.min(info.width - 1, Math.round(x * 70)), Math.min(info.height - 1, Math.round(y * 70))],
            from = (top * info.width + left) * info.channels
        return color.every((value, i) => Math.abs(pixels[from + i]! - value) <= 24)
    }
}
async function applied(d: Draft) {
    const done = await update(d, "apply", { name: "Aceite", replace: false })
    expect((await sceneCall("POST", [done.scene!, "activate"], done.sceneRevision!, undefined, await tableVersion())).status).toBe(200)
    return done
}
/** Põe o Pet do jogador numa casa e devolve os movimentos dele, um a um: onde parou ou `null` se a parede o barrou. */
async function walker(sceneId: string, from: { x: number; y: number }) {
    m.actor = "gm"
    const origin = { kind: "npc", name: "Pet", npcId, sight: { ...normal, member: responsible } }
    expect((await tokens(sceneId, { action: "create", origin, position: from, free: true })).status).toBe(200)
    return async (to: { x: number; y: number }) => {
        m.actor = "p"
        const board: Board = (await (await tokens(sceneId)).json()).data
        const res = await tokens(sceneId, { action: "move", targets: references(board.items), position: to, free: true, stamp: board.barriers!.stamp })
        if (res.status === 409) {
            expect((await res.json()).code).toBe(MOVE_BLOCKED)
            return null
        }
        expect(res.status).toBe(200)
        return ((await (await tokens(sceneId)).json()).data as Board).items[0].position
    }
}
const survey = (d: Draft) => {
    const { graph, plan } = d.current
    const shut = spatialIndex(resolveBlockingSegments({ ...graph, enabled: true }))
    return surveyTerrain({ grid: d.grid, width: d.width, height: d.height, solid: shut, passable: shut, plan: { layout: plan!, grid: d.grid, columns: d.settings.columns, rows: d.settings.rows }, areas: [] })!
}

it("santuário dos quatro globos: escada ao sul, nichos e barreira fechada chegam iguais à mesa", async () => {
    answer = SANCTUARY
    const d = await savedMap({ name: "Santuário", environment: "underground", columns: 15, rows: 15 })
    expect(d.current.graph.doors).toEqual([])
    // Reaberto, é a mesma planta, com os quatro globos e a mesma geometria aprovada.
    const reopened = await data(battlemap(d.id))
    expect(reopened.current).toEqual(d.current)
    expect(reopened.current.plan).toMatchObject({ version: 2, features: [{ kind: "rune" }, ...NICHES.map((_, i) => ({ name: `Globo ${i + 1}` }))] })
    expect(reopened.current.lights).toEqual(NICHES.map(([x, y], i) => expect.objectContaining({ ...cell(x, y), description: `Globo ${i + 1}` })))
    // A arte salva: um globo em cada nicho, sobre o piso, e o corredor inteiro livre em volta da barreira.
    const shows = await painted(reopened)
    for (const [x, y] of NICHES) {
        expect(shows(x, y, GLOBE)).toBe(true)
        expect(shows(x + (x < 7.5 ? -0.8 : 0.8), y)).toBe(true)
    }
    for (let turn = 0; turn < 24; turn++) expect(shows(7.5 + 3.7 * Math.cos((turn * Math.PI) / 12), 6 + 3.7 * Math.sin((turn * Math.PI) / 12))).toBe(true)
    expect(shows(1, 6)).toBe(false)
    const place = survey(d)
    for (const [x, y] of [[0.5, 0.5], [7.5, 6]] as const) {
        // Nem na rocha nem dentro da barreira, onde ninguém chega.
        const spot = place.nearest(cell(x, y), 1, [])!
        expect(Math.hypot(spot.x / 70 - 7.5, spot.y / 70 - 6)).toBeGreaterThan(2.7)
        expect(place.fits({ position: spot, size: 1 }, [])).toBe(true)
    }

    const { scene } = await applied(d)
    const move = await walker(scene!, cell(7.5, 13.5))
    // A volta inteira pelo corredor; de cada lado, a barreira fecha o centro, sem porta para o jogador abrir.
    for (const [x, y] of [[7.5, 9.6], [11.3, 9.6], [11.3, 6], [11.3, 2.4], [7.5, 2.4], [3.7, 2.4], [3.7, 6], [3.7, 9.6]] as const) {
        expect(await move(cell(x, y))).toEqual(cell(x, y))
        expect(await move(cell(7.5, 6))).toBeNull()
    }
    // A runa não barra ninguém, e do corredor se entra no nicho.
    expect(await move(cell(4.95, 7.6))).toEqual(cell(4.95, 7.6))
    expect(await move(cell(3.7, 8.5))).toEqual(cell(3.7, 8.5))
    expect(await move(cell(2.3, 8.5))).toEqual(cell(2.3, 8.5))
    expect(await move(cell(1, 13))).toBeNull()
    m.actor = "gm"
    const master = ((await (await tokens(scene!)).json()).data as Board).barriers!
    expect(master.doors).toEqual([])
    expect(master.graph!.walls).toHaveLength(d.current.graph.walls.length)
    const seen = await commit({ action: "replace", stamp: master.stamp, graph: master.graph! })
    expect(seen.perspective.sees(cell(4.6, 9))).toBe(true)
    expect(seen.perspective.sees(cell(7.5, 6))).toBe(false)
}, 60000)

it("gruta com duas bocas, câmara, túnel sinuoso e bifurcação: sem porta nem parede interna, e a rocha barra o token", async () => {
    answer = CAVE
    // Na revisão, o mestre fecha com um muro curto a passagem a oeste da coluna.
    let drawn = 0
    const d = await savedMap({ name: "Gruta", environment: "underground", columns: 20, rows: 14 }, (graph) => {
        drawn = graph.walls.length
        append(graph, { a: cell(2, 7.2), b: cell(3, 7.2) })
        return graph
    })
    expect(d.current.graph.doors).toEqual([])
    expect(d.current.graph.walls).toHaveLength(drawn + 1)
    const reopened = await data(battlemap(d.id))
    expect(reopened.current).toEqual(d.current)
    // A arte salva mostra o mesmo piso contínuo: os dois ramos são piso, e entre eles há rocha.
    const shows = await painted(reopened)
    for (const [x, y] of [[7, 5], [12, 7], [16.5, 3], [16, 10.5]] as const) expect(shows(x, y)).toBe(true)
    for (const [x, y] of [[16.5, 6.5], [5, 7], [1, 2]] as const) expect(shows(x, y)).toBe(false)
    // E as duas bocas chegam abertas até o último pixel da borda, na largura toda; acima e abaixo delas, a borda é fechada.
    for (const [x, y] of MOUTHS) {
        for (let k = -0.7; k <= 0.71; k += 0.1) for (const inside of [0, 0.1, 0.2, 0.4]) expect(shows(x ? x - inside : inside, y + k), `boca em ${x},${y}: ${inside}, ${k.toFixed(1)}`).toBe(true)
        for (const k of [-3, 2.8]) expect(shows(x, y + k)).toBe(false)
    }
    // As duas bocas seguem abertas depois da edição do mestre e de reabrir.
    for (const mouth of MOUTHS) expect(clearance(reopened.current.graph, mouth)).toBeGreaterThan(0.8)
    const place = survey(d),
        spot = place.nearest(cell(16, 7), 1, [])!
    expect(place.fits({ position: spot, size: 1 }, [])).toBe(true)
    // O meio entre os dois ramos é rocha, mesmo dentro do retângulo que envolve o túnel.
    expect(place.fits({ position: cell(16.5, 6.5), size: 1 }, [])).toBe(false)

    const { scene } = await applied(d)
    const move = await walker(scene!, cell(1.5, 9))
    // O muro do mestre barra o caminho direto; contornando, se passa.
    expect(await move(cell(3.5, 5.5))).toBeNull()
    expect(await move(cell(3.6, 8.7))).toEqual(cell(3.6, 8.7))
    expect(await move(cell(3.6, 5.5))).toEqual(cell(3.6, 5.5))
    // A coluna barra a linha reta; por cima dela se passa.
    expect(await move(cell(7, 8.6))).toBeNull()
    expect(await move(cell(8, 5.5))).toEqual(cell(8, 5.5))
    expect(await move(cell(9, 7))).toEqual(cell(9, 7))
    expect(await move(cell(12, 7))).toEqual(cell(12, 7))
    // Um ramo e depois o outro, sem atravessar a rocha entre eles.
    expect(await move(cell(15, 3))).toEqual(cell(15, 3))
    expect(await move(cell(16, 10.5))).toBeNull()
    expect(await move(cell(12, 7))).toEqual(cell(12, 7))
    expect(await move(cell(14, 10))).toEqual(cell(14, 10))
    // Até a outra boca, na borda leste, e de volta.
    expect(await move(cell(17.5, 10.9))).toEqual(cell(17.5, 10.9))
    expect(await move(cell(19.4, 11))).toEqual(cell(19.4, 11))
    expect(await move(cell(17.5, 10.9))).toEqual(cell(17.5, 10.9))
    expect(await move(cell(14, 10))).toEqual(cell(14, 10))
    // A visão segue o mesmo contorno: alcança a bifurcação, e a rocha esconde o outro ramo.
    m.actor = "gm"
    const master = ((await (await tokens(scene!)).json()).data as Board).barriers!
    for (const mouth of MOUTHS) expect(clearance(master.graph!, mouth)).toBeGreaterThan(0.8)
    const seen = await commit({ action: "replace", stamp: master.stamp, graph: master.graph! })
    expect(seen.perspective.sees(cell(12, 7))).toBe(true)
    expect(seen.perspective.sees(cell(16, 3))).toBe(false)
}, 60000)

it("salão cortado por um abismo: o token do jogador só atravessa pela ponte e enxerga o outro lado", async () => {
    answer = {
        floors: [{ shape: "rect", name: "Salão", x: 1, y: 1, w: 18, h: 8 }],
        accesses: [{ kind: "stairs", x: 3, y: 5 }, { kind: "stairs", x: 16, y: 5 }],
        features: [{ shape: "rect", name: "Fenda", kind: "chasm", x: 9, y: 0, w: 3, h: 10 }],
        paths: [{ name: "Ponte", width: 2, points: P([7, 5], [14, 5]) }],
    }
    const d = await savedMap({ name: "Fenda", environment: "underground", columns: 20, rows: 10 })
    const { scene } = await applied(d)
    const move = await walker(scene!, cell(7, 2.5))
    expect(await move(cell(14, 2.5))).toBeNull()
    expect(await move(cell(10.5, 2.5))).toBeNull()
    m.actor = "gm"
    const master = ((await (await tokens(scene!)).json()).data as Board).barriers!
    expect(master.graph!.walls.filter((w) => w.void)).toHaveLength(d.current.graph.walls.filter((w) => w.void).length)
    // Do mesmo lado de onde não se passa, o outro lado aparece.
    const seen = await commit({ action: "replace", stamp: master.stamp, graph: master.graph! })
    expect(seen.perspective.sees(cell(13, 2.5))).toBe(true)
    expect(await move(cell(7, 5))).toEqual(cell(7, 5))
    expect(await move(cell(10.5, 5))).toEqual(cell(10.5, 5))
    // Do meio da ponte também não se cai no vazio.
    expect(await move(cell(10.5, 2.5))).toBeNull()
    expect(await move(cell(14, 5))).toEqual(cell(14, 5))
    expect(await move(cell(14, 7.5))).toEqual(cell(14, 7.5))
    expect(await move(cell(7, 7.5))).toBeNull()
}, 60000)

it("aldeia vista de cima: o telhado barra o token do jogador, mas não esconde o que há atrás", async () => {
    answer = {
        paths: [{ name: "Estrada", width: 2, points: P([0, 8], [16, 8]) }],
        features: [],
        solids: [
            { shape: "rect", name: "Celeiro", kind: "building", x: 5, y: 2, w: 3, h: 3 },
            { shape: "rect", name: "Rochedo", kind: "rock", x: 11, y: 2, w: 1, h: 3 },
        ],
    }
    const d = await savedMap({ name: "Aldeia", environment: "outdoor", columns: 16, rows: 10 })
    expect(d.current.graph.walls.filter((w) => w.seeThrough)).toHaveLength(4)
    const { scene } = await applied(d)
    const move = await walker(scene!, cell(3, 3.5))
    expect(await move(cell(9.5, 3.5))).toBeNull()
    // O jogador recebe a mesma lista de uma beirada de abismo: nada diz que ali é um telhado.
    const seenByPlayer = JSON.stringify(await (await tokens(scene!)).json())
    expect(seenByPlayer).not.toContain("seeThrough")
    m.actor = "gm"
    const master = ((await (await tokens(scene!)).json()).data as Board).barriers!
    expect(master.graph!.walls.filter((w) => w.seeThrough)).toHaveLength(4)
    const seen = await commit({ action: "replace", stamp: master.stamp, graph: master.graph! })
    expect(seen.perspective.sees(cell(6.5, 3.5))).toBe(true)
    expect(seen.perspective.sees(cell(9.5, 3.5))).toBe(true)
    // O rochedo, atrás dele, continua tapando.
    expect(seen.perspective.sees(cell(13, 3.5))).toBe(false)
}, 60000)

it("aldeia no escuro: a tocha ilumina o telhado e o terreno além dele, e o rochedo faz sombra", async () => {
    answer = {
        paths: [{ name: "Estrada", width: 2, points: P([0, 9], [16, 9]) }],
        features: [],
        solids: [
            { shape: "rect", name: "Celeiro", kind: "building", x: 5, y: 2, w: 3, h: 3 },
            { shape: "rect", name: "Rochedo", kind: "rock", x: 11, y: 2, w: 1, h: 3 },
        ],
    }
    const { scene } = await applied(await savedMap({ name: "Aldeia", environment: "outdoor", columns: 16, rows: 10 }))
    // O jogador olha do sudeste, com linha livre até os três pontos: o que ele deixa de ver é só falta de luz.
    await walker(scene!, cell(13.5, 8))
    const torch = { enabled: true, bright: 16, dim: 4, intensity: 1, angle: 360, direction: 0, color: "#ffffff" }
    const place = async (name: string, position: { x: number; y: number }, then?: object) => {
        expect((await tokens(scene!, { action: "create", origin: { kind: "npc", name, npcId }, position, free: true })).status).toBe(200)
        const made = ((await (await tokens(scene!)).json()).data as Board).items.find((t) => t.position.x === position.x && t.position.y === position.y)!
        if (then) expect((await tokens(scene!, { ...then, targets: references([made]) })).status).toBe(200)
        return made.id
    }
    await place("Tocha", cell(3, 3.5), { action: "edit", patch: { light: torch } })
    const lit = await place("Vulto", cell(9.5, 4)),
        hidden = await place("Emboscada", cell(9.5, 3), { action: "visibility", scope: "single", hidden: true })
    const master = ((await (await tokens(scene!)).json()).data as Board).barriers!
    const [roof, beyond, shadow] = [cell(6.5, 3.5), cell(9.5, 3.5), cell(13, 3.5)]
    const day = await commit({ action: "replace", stamp: master.stamp, graph: master.graph! })
    expect([roof, beyond, shadow].map(day.perspective.sees)).toEqual([true, true, true])
    await editTable(
        new NextRequest("http://localhost/", {
            method: "POST",
            headers: { "If-Match": String(await tableVersion()), "X-Access-Version": "1", "X-Operation": crypto.randomUUID() },
            body: JSON.stringify({ kind: "vision", cmd: { action: "ambient", stamp: day.board.barriers!.stamp, ambient: { ...daylight, level: "dark" } } }),
        }),
        { params: Promise.resolve({ id }) },
    ).then((res) => expect(res.status).toBe(200))
    const dark = ((await (await tokens(scene!)).json()).data as Board).barriers!
    const night = await commit({ action: "replace", stamp: dark.stamp, graph: dark.graph! })
    expect([roof, beyond, shadow].map(night.perspective.sees)).toEqual([true, true, false])
    // No quadro entregue ao jogador: quem está além do telhado aparece iluminado; quem está oculto, não.
    m.actor = "p"
    const delivered: Board = (await (await tokens(scene!)).json()).data
    expect(delivered.items.map((t) => t.id)).toContain(lit)
    expect(JSON.stringify(delivered)).not.toContain(hidden)
    // A máscara que o navegador desenha, com as fontes e as paredes que a sala envia a este jogador.
    const { grid, scene: sources, walls } = night.perspective
    const { x: width, y: height } = cell(16, 10)
    const mask = playerLight({ grid, width, height, items: () => delivered.items })
    mask.update({ scene: sources((key) => `k${key}`), walls: walls() })
    mask.read()
    const drawn = [roof, beyond, shadow].map(({ x, y }) => {
        const { layers } = mask.pixels([Math.round(x), Math.round(y), 1, 1], 1)
        return { lit: layers[LIT]![0]! > 0, covered: layers[COVER]![3] === 255 }
    })
    expect(drawn).toEqual([{ lit: true, covered: false }, { lit: true, covered: false }, { lit: false, covered: true }])
}, 60000)
