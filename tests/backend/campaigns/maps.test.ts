import { it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest"
import { NextRequest } from "next/server"
import sharp from "sharp"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { Maps, MapVersions, MapAssets } from "@/features/campaigns/models/maps"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { ensureCampaignIndexes } from "@/lib/db/migrations/ensure-campaign-indexes"
import { GET } from "@/app/api/campaigns/[id]/maps/[[...path]]/route"
import { DomainError } from "@/lib/api/route"
import { isPrivateUploadKey } from "@/lib/storage/public-proxy"
const m = vi.hoisted(() => ({ audit: vi.fn(), publish: vi.fn(), put: vi.fn(), remove: vi.fn(), get: vi.fn() }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: m.audit }))
vi.mock("@/lib/storage/s3", () => ({ uploadFile: m.put, deleteFile: m.remove, getFileObject: m.get }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: m.publish }))
vi.mock("@/features/auth/server/actor", () => ({
    requirePermissionActor: async (key: string) => {
        if (!actor || actor === "blocked" || key !== "campaigns.play") throw new DomainError(actor ? 403 : 401, "Sem acesso")
        return { id: actor, permissions: ["*"] }
    },
}))
let repl: MongoMemoryReplSet, id: string, actor: string, png: Uint8Array<ArrayBuffer>
beforeAll(async () => {
    repl = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(repl.getUri())
    await ensureCampaignIndexes()
    png = new Uint8Array(
        await sharp({ create: { width: 128, height: 120, channels: 3, background: "blue" } })
            .png()
            .toBuffer(),
    )
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await repl?.stop()
}, 30000)
beforeEach(async () => {
    vi.resetAllMocks()
    m.get.mockResolvedValue({ body: png })
    actor = "owner"
    id = String((await CampaignModel.create({ name: "Mesa", ownerId: actor }))._id)
    await MemberModel.create((["owner", "player"] as const).map((userId) => ({ userId, campaignId: id, role: userId, primaryColor: "#ffffff" })))
})
async function call(
    path = "",
    method = "GET",
    revision = 1,
    operation: string = crypto.randomUUID(),
    body: BodyInit = png,
    type = "image/png",
    reuse = false,
) {
    const req = new NextRequest("http://localhost/api/campaigns/" + id + "/maps/" + path, {
        method,
        headers: {
            "X-Operation": operation,
            "X-Map-Name": "Ponte",
            "If-Match": String(revision),
            "Content-Type": type,
            "X-Reuse-Grid": String(reuse),
        },
        body: method === "GET" ? undefined : body,
    })
    return GET(req, { params: Promise.resolve({ id, path: path ? path.split("/") : [] }) })
}
async function create() {
    const res = await call("", "POST")
    expect(res.status).toBe(201)
    return (await res.json()).data
}
it("confirma uma única versão e auditoria sob reenvios concorrentes", async () => {
    const op = crypto.randomUUID()
    const responses = await Promise.all([call("", "POST", 1, op), call("", "POST", 1, op)])
    expect(responses.map((r) => r.status).sort()).toEqual([200, 201])
    expect(await Maps.countDocuments({ campaignId: id })).toBe(1)
    expect(await MapAssets.countDocuments({ campaignId: id })).toBe(1)
    expect(m.audit).toHaveBeenCalledTimes(1)
    expect(m.publish).toHaveBeenCalledWith(["private-campaigns-u-owner"], "campaigns.maps.changed", { campaignId: id })
    expect((await (await call()).json()).data.total).toBe(1)
})
it("preserva versões, cópia, grade e original privado", async () => {
    const map = await create(),
        grid = { ...initialGrid, size: 61.233, x: -7 }
    const patch = () => call(map.id, "PATCH", 1, undefined, JSON.stringify({ name: "ilha", grid }), "application/json")
    expect((await patch()).headers.get("X-Revision")).toBe("2")
    expect((await patch()).status).toBe(409)
    const copy = (await (await call(map.id + "/duplicate", "POST", 2)).json()).data
    expect(copy.grid).toEqual(grid)
    expect(m.put).toHaveBeenCalledTimes(2)
    expect((await call(map.id + "/replace", "POST", 2)).status).toBe(200)
    expect((await (await call(map.id + "/versions")).json()).data).toHaveLength(3)
    expect((await (await call(copy.id)).json()).data.grid).toEqual(grid)
    expect(m.remove).not.toHaveBeenCalled()
    expect((await call(map.image.split("/maps/")[1])).status).toBe(200)
    expect(isPrivateUploadKey(m.get.mock.calls[0][0])).toBe(true)
    expect(JSON.stringify(map)).not.toContain("storageKey")
    expect((await call(map.id + "/archive", "POST", 3)).status).toBe(200)
    expect((await call(map.id + "/restore", "POST", 4)).status).toBe(200)
})
it.each([
    ["", 401],
    ["blocked", 403],
    ["player", 403],
    ["outside", 404],
])("protege inclusive o binário para %s", async (user, status) => {
    const map = await create()
    actor = String(user)
    for (const path of ["", map.id, map.thumbnail.split("/maps/")[1], map.image.split("/maps/")[1]])
        expect((await call(path)).status).toBe(status)
    expect((await call(map.id, "PATCH")).status).toBe(status)
    expect(m.get).not.toHaveBeenCalled()
})
it("revoga vínculo e isola campanhas", async () => {
    const map = await create(),
        other = await CampaignModel.create({ name: "Outra", ownerId: actor })
    await MemberModel.create({ campaignId: other._id, userId: actor, primaryColor: "#ffffff", role: "owner" })
    id = String(other._id)
    expect((await call(map.image.split("/maps/")[1])).status).toBe(404)
    await MemberModel.updateOne({ campaignId: id }, { status: "removed" })
    expect((await call()).status).toBe(404)
})
it("editar só o nome mantém calibração pendente; não entrega revisão alheia em repetição atrasada", async () => {
    const map = await create(),
        op = crypto.randomUUID()
    const rename = (rev: number, operation: string) =>
        call(map.id, "PATCH", rev, operation, JSON.stringify({ name: "Novo nome" }), "application/json")
    const renamed = await rename(1, op)
    expect((await renamed.json()).data).toMatchObject({ revision: 2, calibrated: false })
    expect((await rename(1, op)).status).toBe(200)
    expect((await rename(2, crypto.randomUUID())).status).toBe(200)
    expect((await rename(1, op)).status).toBe(409)
    expect(await MapVersions.countDocuments({ campaignId: id })).toBe(3)
})
it("recusa arquivos inválidos antes do storage", async () => {
    for (const bytes of [new Uint8Array(), png.slice(0, 35), new Uint8Array(12)])
        expect((await call("", "POST", 1, undefined, bytes)).status).toBe(415)
    expect((await call("", "POST", 1, undefined, png, "image/jpeg")).status).toBe(415)
    expect((await call("", "POST", 1, undefined, new Uint8Array(33554433))).status).toBe(413)
    expect(m.put).not.toHaveBeenCalled()
})
it("compensa falhas do original e miniatura e aceita nova tentativa", async () => {
    const op = crypto.randomUUID()
    m.put.mockRejectedValueOnce(Error("segredo")).mockResolvedValueOnce(null).mockRejectedValueOnce(Error())
    for (let i = 0; i < 2; i++) {
        const r = await call("", "POST", 1, op)
        expect(r.status).toBe(502)
        expect(await r.text()).not.toContain("segredo")
    }
    expect(await MapAssets.countDocuments({ campaignId: id })).toBe(0)
    expect((await call("", "POST", 1, op)).status).toBe(201)
})
it("revalida arquivamento durante upload e preserva leitura", async () => {
    const map = await create()
    m.put.mockImplementationOnce(async () => CampaignModel.updateOne({ _id: id }, { status: "archived" }))
    expect((await call(map.id + "/replace", "POST")).status).toBe(409)
    expect(m.remove).toHaveBeenCalledTimes(2)
    expect((await call(map.id)).status).toBe(200)
    expect(await MapVersions.countDocuments({ campaignId: id })).toBe(1)
})
it("só aproveita calibração ao substituir por imagem proporcional", async () => {
    const map = await create(),
        grid = { ...initialGrid, x: -12.11, y: 3.8, size: 42.37, rotation: 3.15 }
    expect((await call(map.id, "PATCH", 1, undefined, JSON.stringify({ name: "Ilha", grid }), "application/json")).status).toBe(200)
    async function replace(height: number, revision: number) {
        const bytes = await sharp({ create: { width: 256, height, channels: 3, background: "blue" } })
            .png()
            .toBuffer()
        const r = await call(map.id + "/replace", "POST", revision, undefined, new Uint8Array(bytes), "image/png", true)
        return (await r.json()).data
    }
    expect(await replace(240, 2)).toMatchObject({ calibrated: true, grid: { ...grid, x: -24.22, y: 7.6, size: 84.74 } })
    expect(await replace(250, 3)).toMatchObject({ calibrated: false, grid: initialGrid })
})
it("rejeita IDs de versão de outro mapa e requer associação para a miniatura", async () => {
    const first = await create(),
        second = await create()
    const path = first.thumbnail.split("/maps/")[1]
    expect((await call(path.replace(first.id, second.id))).status).toBe(404)
    const res = await call(path)
    expect(res.headers.get("cache-control")).toBe("private, no-store")
    expect(res.headers.get("content-type")).toBe("image/webp")
    expect(m.get).toHaveBeenCalledTimes(1)
})
it("preserva o mapa confirmado quando o armazenamento falha durante a leitura", async () => {
    const map = await create()
    m.get.mockRejectedValueOnce(Error("segredo"))
    const response = await call(map.image.split("/maps/")[1])
    expect(response.status).toBe(502)
    expect(await response.text()).not.toContain("segredo")
    expect(m.remove).not.toHaveBeenCalled()
})
