import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { NextRequest } from "next/server"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { MapAssets, Maps, MapVersions } from "@/features/campaigns/models/maps"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { MAP_CACHE_HEADER, MAP_KEY_HEADER } from "@/features/desktop/cache-contract"
import { GET as image } from "@/app/api/campaigns/[id]/table/image/[version]/route"
import { GET as thumbnail } from "@/app/api/campaigns/[id]/table/thumbnail/[version]/route"
import { DomainError } from "@/lib/api/route"

const m = vi.hoisted(() => ({ get: vi.fn(), audit: vi.fn(), publish: vi.fn(), snapshot: vi.fn() }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: m.audit }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: m.publish }))
vi.mock("@/lib/storage/s3", () => ({ getFileObject: m.get }))
vi.mock("@/features/campaigns/server/maps", async (original) => {
    const real = await original<typeof import("@/features/campaigns/server/maps")>()
    return {
        ...real,
        snapshot: async (...args: Parameters<typeof real.snapshot>) => {
            const found = await real.snapshot(...args)
            await m.snapshot()
            return found
        },
    }
})
vi.mock("@/features/auth/server/actor", () => ({
    requirePermissionActor: async () => {
        if (!actor) throw new DomainError(401, "Acesso negado")
        return { id: actor, realUserId: real ?? actor }
    },
}))

const scene = "a".repeat(24),
    other = "b".repeat(24)
let db: MongoMemoryReplSet, id: string, actor: string, real: string | undefined, floor: Record<string, unknown>
beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await db?.stop()
})
beforeEach(async () => {
    vi.resetAllMocks()
    vi.stubEnv("AUTH_SECRET", "segredo-de-teste")
    m.get.mockImplementation(async () => ({ body: new Response("mapa").body }))
    actor = "player"
    real = undefined
    id = String((await CampaignModel.create({ name: "Mesa", ownerId: "owner" }))._id)
    await MemberModel.create((["owner", "player", "other"] as const).map((userId) => ({ userId, campaignId: id, role: userId === "owner" ? ("owner" as const) : ("player" as const), primaryColor: "#ffffff" })))
    const entry = { campaignId: id, operation: "map", createdBy: "owner" }
    const asset = await MapAssets.create({ ...entry, width: 640, height: 480, state: "ready", storageKey: "secret", thumbnailKey: "secret-thumb", mimeType: "image/png" })
    const map = await Maps.create({ ...entry, status: "active", name: "mapa" })
    const version = await MapVersions.create({ ...entry, mapId: String(map._id), version: 1, assetId: String(asset._id), grid: initialGrid, calibrated: true })
    floor = { sceneId: scene, sceneRevision: 1, name: "Cripta", mapId: String(map._id), mapVersionId: String(version._id), grid: initialGrid, imageRevision: 1 }
    await publish({})
})
const publish = (patch: object, version = 1) => CampaignModel.updateOne({ _id: id }, { $set: { table: { version, activeScene: { ...floor, ...patch } } } })
type Ask = { expected?: string | null; tag?: string; version?: string; route?: typeof image }
function ask({ expected = `${scene}:1`, tag, version = "1", route = image }: Ask = {}) {
    const headers = { ...(expected === null ? {} : { [MAP_CACHE_HEADER]: expected }), ...(tag ? { "If-None-Match": tag } : {}) }
    return route(new NextRequest("http://localhost/", { headers }), { params: Promise.resolve({ id, version }) })
}
const key = (response: Response) => response.headers.get(MAP_KEY_HEADER)
const revoke = async () => void (await MemberModel.updateOne({ campaignId: id, userId: "player" }, { status: "removed" }))

it("entrega o arquivo e depois só confirma, com a mesma chave e sem ler o armazenamento", async () => {
    const first = await ask(),
        tag = first.headers.get("ETag")!
    expect([first.status, await first.text()]).toEqual([200, "mapa"])
    expect(Buffer.from(key(first)!, "base64")).toHaveLength(32)
    m.get.mockClear()
    const again = await ask({ tag })
    expect([again.status, key(again)]).toEqual([304, key(first)])
    expect(m.get).not.toHaveBeenCalled()
    expect((await ask({ tag: '"outro"' })).status).toBe(200)
})
it("a miniatura não responde pelo original, nem a chave dela", async () => {
    const full = await ask(),
        small = await ask({ route: thumbnail })
    expect(key(small)).not.toBe(key(full))
    expect((await ask({ route: thumbnail, tag: full.headers.get("ETag")! })).status).toBe(200)
})
it("o pedido comum continua igual e nunca leva a chave", async () => {
    const plain = await ask({ expected: null }),
        tag = plain.headers.get("ETag")!
    expect([plain.status, plain.headers.get("Cache-Control"), plain.headers.get("Vary"), key(plain)]).toEqual([200, "private, no-cache", "Cookie", null])
    const again = await ask({ expected: null, tag })
    expect([again.status, key(again)]).toEqual([304, null])
    expect((await ask({ expected: null, version: "2" })).status).toBe(404)
})
it("cada pessoa, vínculo e acesso tem a própria chave", async () => {
    const keys = [key(await ask())]
    actor = "other"
    keys.push(key(await ask()))
    actor = "player"
    await CampaignModel.updateOne({ _id: id }, { $inc: { accessVersion: 1 } })
    keys.push(key(await ask()))
    expect(new Set(keys).size).toBe(3)
    expect(keys).not.toContain(null)
})
it.each([
    ["antes", async () => void (await revoke()), async () => {}],
    ["durante", async () => {}, revoke],
])("acesso perdido %s da confirmação não recebe o 304", async (_, before, during) => {
    const tag = (await ask()).headers.get("ETag")!
    await before()
    m.snapshot.mockImplementationOnce(during)
    const answer = await ask({ tag })
    expect([answer.status, key(answer)]).toEqual([404, null])
})
it("a mudança de acesso durante a confirmação recusa sem dizer que ele acabou", async () => {
    const tag = (await ask()).headers.get("ETag")!
    m.snapshot.mockImplementationOnce(async () => void (await CampaignModel.updateOne({ _id: id }, { $inc: { accessVersion: 1 } })))
    expect((await ask({ tag })).status).toBe(409)
})
it("outra cena, outra revisão ou outra publicação na mesma mesa recusa a abertura antiga", async () => {
    const tag = (await ask()).headers.get("ETag")!
    for (const expected of [`${other}:1`, `${scene}:2`, "qualquer"]) expect((await ask({ tag, expected })).status, expected).toBe(409)
    expect((await ask({ tag, version: "2" })).status).toBe(409)
    // A cena muda, mas a versão da mesa fica.
    await publish({ sceneId: other })
    expect((await ask({ tag })).status).toBe(409)
})
it("na simulação do Perfix o mapa abre, mas não há chave para guardá-lo", async () => {
    real = "admin"
    const answer = await ask()
    expect([answer.status, key(answer)]).toEqual([200, null])
})
it("a chave não passa por auditoria nem por evento", async () => {
    const secret = key(await ask())!
    expect(JSON.stringify([m.audit.mock.calls, m.publish.mock.calls])).not.toContain(secret)
})
