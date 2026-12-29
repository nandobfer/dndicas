import { beforeAll, beforeEach, afterAll, it, vi, expect } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { NextRequest } from "next/server"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { Maps, MapAssets, MapVersions } from "@/features/campaigns/models/maps"
import { Scenes, SceneOperations } from "@/features/campaigns/models/scenes"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { GET as scenes } from "@/app/api/campaigns/[id]/scenes/[[...path]]/route"
import { GET as table } from "@/app/api/campaigns/[id]/table/route"
import { GET as image } from "@/app/api/campaigns/[id]/table/image/[version]/route"
import { GET as thumbnail } from "@/app/api/campaigns/[id]/table/thumbnail/[version]/route"
import { DomainError } from "@/lib/api/route"
import { collect, outcomes } from "../telemetry/signals"
import { offTable } from "./legacy-draft"
import { archiveCampaign } from "@/features/campaigns/server/campaigns"
const m = vi.hoisted(() => ({ publish: vi.fn(), audit: vi.fn(), get: vi.fn() }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: m.audit }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: m.publish }))
vi.mock("@/lib/storage/s3", () => ({ getFileObject: m.get }))
vi.mock("@/features/auth/server/actor", () => ({
    requirePermissionActor: async (key: string) => {
        if (!actor || actor === "blocked" || key !== "campaigns.play") throw new DomainError(actor ? 403 : 401, "Acesso negado")
        return { id: actor }
    },
}))
vi.mock("@/features/perfix/server/access", () => ({ roleRows: async () => [{ id: "r", ativo: true, permissoes: ["campaigns.play"] }] }))
vi.mock("@/features/users/models/user", () => ({
    User: {
        find: () => ({
            select: () => ({
                lean: async () => [
                    { _id: "owner", roles: ["r"] },
                    { _id: "player", roles: ["r"] },
                    { _id: "blocked", roles: [] },
                ],
            }),
        }),
    },
}))
let db: MongoMemoryReplSet, id: string, actor: string, mapId: string, mapVersionId: string
beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
    await Promise.all([Scenes, SceneOperations, Maps, MapAssets, MapVersions, CampaignModel, MemberModel].map((m) => m.createIndexes()))
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await db?.stop()
})
beforeEach(async () => {
    vi.resetAllMocks()
    actor = "owner"
    id = String((await CampaignModel.create({ name: "Mesa", ownerId: actor }))._id)
    await MemberModel.create(
        ["owner", "player", "blocked"].map(
            (userId) => ({ userId, campaignId: id, role: userId === "owner" ? "owner" : "player", primaryColor: "#ffffff" }) as const,
        ),
    )
    const entry = { campaignId: id, operation: "map", createdBy: actor }
    const asset = await MapAssets.create({ ...entry, width: 640, height: 480, state: "ready", storageKey: "secret", mimeType: "image/png" })
    const map = new Maps({ ...entry, status: "active", name: "mapa secreto" })
    mapId = String(map._id)
    mapVersionId = String(
        (await MapVersions.create({ ...entry, mapId, version: 1, assetId: String(asset._id), grid: initialGrid, calibrated: true }))._id,
    )
    map.currentVersionId = mapVersionId
    await map.save()
})
const req = () => new NextRequest("http://localhost/")
const state = () => table(req(), { params: Promise.resolve({ id }) })
const file = (version = "1") => image(req(), { params: Promise.resolve({ id, version }) })
function call(path = "", method = "GET", name = "A", version = 0, revision = 1, operation: string = crypto.randomUUID()) {
    return scenes(
        new NextRequest("http://localhost/", {
            method,
            headers: { "X-Operation": operation, "If-Match": String(revision), "X-Table-Version": String(version) },
            body: method === "GET" ? undefined : JSON.stringify({ name, mapId, mapVersionId }),
        }),
        { params: Promise.resolve({ id, path: path ? path.split("/") : [] }) },
    )
}
async function create() {
    const res = await call("", "POST")
    expect(res.status).toBe(201)
    return String((await res.json()).data.id)
}
it("preserva publicação, cópia e versão imutável até exclusão explícita", async () => {
    expect((await (await state()).json()).data).toEqual({ version: 0, activeScene: null })
    const a = await create()
    expect((await call(a + "/activate", "POST")).status).toBe(200)
    expect(m.publish).toHaveBeenCalledWith(
        expect.arrayContaining(["private-campaigns-u-owner", "private-campaigns-u-player"]),
        "campaigns.table.changed",
        { campaignId: id, version: 1 },
    )
    await Maps.updateOne({ _id: mapId }, { status: "archived", currentVersionId: "outra" })
    m.publish.mockClear()
    const b = (await (await call(a + "/duplicate", "POST")).json()).data.id
    expect((await call(b, "PATCH", "Segredo B")).status).toBe(200)
    expect((await (await call(a)).json()).data).toMatchObject({ name: "A", mapVersionId })
    // Uma janela que ainda via a cena fora da mesa não expõe o nome novo sem querer.
    const stale = await call(a, "PATCH", "Segredo A")
    expect([stale.status, (await stale.json()).code]).toEqual([409, "SCENE_ON_TABLE"])
    expect(JSON.stringify(m.publish.mock.calls)).not.toMatch(/Segredo|player|blocked/)
    actor = "player"
    const dto = (await (await state()).json()).data
    expect(dto).toMatchObject({ version: 1, activeScene: { name: "A", id: a, width: 640 } })
    expect(JSON.stringify(dto)).not.toMatch(new RegExp(`Segredo|${b}|${mapId}|secret|${mapVersionId}`))
    actor = "owner"
    expect((await call(b, "DELETE", "", 1, 2)).status).toBe(200)
    expect((await call(a + "/activate", "POST", "", 1)).status).toBe(200)
    expect((await (await state()).json()).data.version).toBe(1)
    const op = crypto.randomUUID()
    for (let j = 0; j < 2; j++) expect((await call(a, "DELETE", "", 1, 1, op)).status).toBe(200)
    expect((await file()).status).toBe(404)
    expect((await (await state()).json()).data).toEqual({ version: 2, activeScene: null })
})
it("mostra separado o que está na mesa e o nome e o mapa que ficaram guardados", async () => {
    const a = await create()
    expect((await call(a + "/activate", "POST")).status).toBe(200)
    const original = (await (await call()).json()).data.items[0]
    const entry = { campaignId: id, operation: "new-map", createdBy: actor }
    const map = new Maps({ ...entry, status: "active", name: "Ruínas" })
    const assetId = (await MapVersions.findById(mapVersionId))!.assetId
    mapId = String(map._id)
    mapVersionId = String((await MapVersions.create({ ...entry, mapId, version: 2, assetId, grid: initialGrid, calibrated: true }))._id)
    map.currentVersionId = mapVersionId
    await map.save()
    expect((await offTable(id, () => call(a, "PATCH", "Cripta"))).status).toBe(200)
    const { active, items } = (await (await call()).json()).data
    expect(active).toMatchObject({ name: "A", mapName: "mapa secreto", mapVersion: 1, thumbnail: original.thumbnail })
    expect(items[0]).toMatchObject({ name: "Cripta", mapName: "Ruínas", mapVersion: 2 })
    expect(items[0].thumbnail).not.toBe(active.thumbnail)
    expect(items[0]).toMatchObject({
        state: "active",
        live: { name: "A", mapName: "mapa secreto", mapVersion: 1, thumbnail: original.thumbnail },
        pending: { name: { from: "A", to: "Cripta" }, map: { from: "mapa secreto · v1", to: "Ruínas · v2" } },
    })
    const blocked = await call(a, "PATCH", "Outra", 1, 2)
    expect([blocked.status, (await blocked.json()).code]).toEqual([409, "SCENE_MAP_PENDING"])
    expect((await call(a + "/apply", "POST", "", 1, 2)).status).toBe(200)
    expect((await (await call()).json()).data).toMatchObject({ version: 2, active: { name: "Cripta", mapName: "Ruínas" }, items: [{ live: null, pending: null }] })
})
it("recusa calibração pendente, mapa estranho e campanha arquivada", async () => {
    await MapVersions.updateOne({ _id: mapVersionId }, { calibrated: false })
    expect((await call("", "POST")).status).toBe(400)
    await MapVersions.updateOne({ _id: mapVersionId }, { campaignId: "outra" })
    expect((await call("", "POST")).status).toBe(404)
    await CampaignModel.updateOne({ _id: id }, { status: "archived" })
    expect((await call("", "POST")).status).toBe(409)
    expect(m.audit).not.toHaveBeenCalled()
    expect(m.publish).not.toHaveBeenCalled()
})
it("serializa repetições, edições e ativações", async () => {
    const op = crypto.randomUUID()
    const pair = await Promise.all([1, 2].map(() => call("", "POST", "A", 0, 1, op)))
    expect(pair.map((r) => r.status).sort()).toEqual([200, 201])
    expect(m.audit).toHaveBeenCalledTimes(1)
    expect(m.publish).toHaveBeenCalledTimes(1)
    const a = (await pair[0].json()).data.id,
        b = await create()
    collect()
    const before = outcomes("scene.activate")
    expect((await Promise.all([a, b].map((x) => call(x + "/activate", "POST")))).map((r) => r.status).sort()).toEqual([200, 409])
    expect(outcomes("scene.activate")).toEqual({ ...before, ok: (before.ok ?? 0) + 1, conflict: (before.conflict ?? 0) + 1 })
    const active = (await (await state()).json()).data.activeScene.id,
        other = active === a ? b : a
    expect((await Promise.all(["X", "Y"].map((x) => call(other, "PATCH", x)))).map((r) => r.status).sort()).toEqual([200, 409])
    const race = await Promise.all([call(other + "/activate", "POST", "", 1, 2), call(other, "DELETE", "", 1, 2)])
    expect(race.map((r) => r.status).sort()).toEqual([200, 409])
})
it("nega acesso sem permissão ou vínculo e reserva preparação ao mestre", async () => {
    const a = await create()
    for (const [user, status] of [
        ["", 401],
        ["blocked", 403],
        ["admin", 404],
        ["player", 403],
    ] as const) {
        actor = user
        expect((await call()).status).toBe(status)
        expect((await call(a + "/activate", "POST")).status).toBe(status)
        if (user !== "player") expect((await state()).status).toBe(status)
    }
    for (const status of ["left", "removed"]) {
        await MemberModel.updateOne({ campaignId: id, userId: "player" }, { status })
        expect((await state()).status).toBe(404)
    }
})
it("protege o arquivo inclusive durante a leitura", async () => {
    const a = await create()
    await call(a + "/activate", "POST")
    actor = "player"
    const sharp = (await import("sharp")).default
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#ff0000" } })
        .png()
        .toBuffer()
    m.get.mockResolvedValueOnce({ body: new Response(new Uint8Array(png)).body })
    const response = await file()
    // O navegador guarda a cópia, mas confere o acesso a cada uso. O arquivo vai inteiro, sem recorte (DND-107).
    expect(response.headers.get("Cache-Control")).toBe("private, no-cache")
    expect(Buffer.from(await response.arrayBuffer()).equals(png)).toBe(true)
    const cancel = vi.fn()
    m.get.mockImplementationOnce(async () => {
        await MemberModel.updateOne({ campaignId: id, userId: "player" }, { status: "removed" })
        return { body: new ReadableStream({ cancel }) }
    })
    expect((await file()).status).toBe(404)
    expect(cancel).toHaveBeenCalled()
})
it("entrega a miniatura publicada pelas mesmas regras do original, sem expor a biblioteca", async () => {
    const thumb = (headers = {}, version = "1") => thumbnail(new NextRequest("http://localhost/", { headers }), { params: Promise.resolve({ id, version }) })
    await call((await create()) + "/activate", "POST")
    actor = "player"
    // Mapa sem miniatura guardada: a mesa abre só pelo original.
    expect((await (await state()).json()).data.activeScene).not.toHaveProperty("thumbnail")
    expect((await thumb()).status).toBe(404)
    await MapAssets.updateOne({ campaignId: id }, { thumbnailKey: "secret-thumb" })
    const { activeScene } = (await (await state()).json()).data
    expect(activeScene.thumbnail).toBe(activeScene.image.replace("/table/image/", "/table/thumbnail/"))
    expect(JSON.stringify(activeScene)).not.toMatch(/secret/)

    m.get.mockImplementation(async () => ({ body: new Response("x").body }))
    const small = await thumb(),
        full = await file()
    expect(m.get.mock.calls.map(([key]) => key)).toEqual(["secret-thumb", "secret"])
    expect([small.headers.get("Content-Type"), small.headers.get("Cache-Control"), small.headers.get("Vary")]).toEqual(["image/webp", "private, no-cache", "Cookie"])
    const etag = small.headers.get("ETag")!
    expect(etag).toBeTruthy()
    expect(etag).not.toBe(full.headers.get("ETag"))
    expect((await thumb({ "If-None-Match": etag })).status).toBe(304)
    expect((await thumb({ "If-None-Match": full.headers.get("ETag")! })).status).toBe(200)
    expect((await thumb({}, "2")).status).toBeGreaterThanOrEqual(400)

    const cancel = vi.fn()
    m.get.mockImplementationOnce(async () => {
        await MemberModel.updateOne({ campaignId: id, userId: "player" }, { status: "removed" })
        return { body: new ReadableStream({ cancel }) }
    })
    expect((await thumb()).status).toBe(404)
    expect(cancel).toHaveBeenCalled()
    // Sem acesso, nem a revalidação da cópia guardada responde.
    expect((await thumb({ "If-None-Match": etag })).status).toBe(404)
    actor = ""
    expect((await thumb()).status).toBe(401)
})
it("serializa publicação com arquivamento e recusa novas gravações", async () => {
    const a = await create()
    const [published] = await Promise.all([call(a + "/activate", "POST"), archiveCampaign(id, actor)])
    expect([200, 409]).toContain(published.status)
    const archived = await CampaignModel.findById(id)
    expect(archived?.status).toBe("archived")
    expect(archived?.table?.version ?? 0).toBe(published.ok ? 1 : 0)
    expect((await state()).status).toBe(409)
    expect((await call(a, "PATCH", "Bloqueado")).status).toBe(409)
})
it("não desfaz a publicação se o transporte falhar e exclui perfis sem permissão", async () => {
    const a = await create()
    m.publish.mockClear()
    m.publish.mockImplementation(async (_: string[], event: string) => {
        if (event === "campaigns.table.changed") throw Error("broker")
    })
    expect((await call(a + "/activate", "POST")).status).toBe(200)
    const event = m.publish.mock.calls.find(([, name]) => name === "campaigns.table.changed")!
    expect(event[0]).not.toContain("private-campaigns-u-blocked")
    expect(event[2]).toEqual({ campaignId: id, version: 1 })
    expect((await (await state()).json()).data.version).toBe(1)
})
it("reverte a publicação quando o registro da operação falha", async () => {
    const a = await create()
    m.publish.mockClear()
    m.audit.mockClear()
    const spy = vi.spyOn(SceneOperations.prototype, "save").mockRejectedValueOnce(new Error("falha simulada"))
    try {
        expect((await call(a + "/activate", "POST")).status).toBe(500)
    } finally {
        spy.mockRestore()
    }
    expect((await (await state()).json()).data.version).toBe(0)
    expect(m.publish).not.toHaveBeenCalled()
    expect(m.audit).not.toHaveBeenCalled()
})
