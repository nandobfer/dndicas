import { beforeAll, afterAll, beforeEach, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { NextRequest } from "next/server"
import sharp from "sharp"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { Assets, Jobs, Shares } from "@/features/campaigns/models/media"
import { Characters } from "@/features/campaigns/models/preparation"
import { ensureCampaignIndexes } from "@/lib/db/migrations/ensure-campaign-indexes"
import { mediaRoute } from "@/features/campaigns/server/media/route"
import { GET as characters } from "@/app/api/campaigns/[id]/characters/[[...path]]/route"
import { removeMember } from "@/features/campaigns/server/members"
import { DomainError } from "@/lib/api/route"
import { isPrivateUploadKey } from "@/lib/storage/public-proxy"
import { presentations } from "@/features/campaigns/server/media/realtime"
import type { GenerateDndImageInput } from "@/features/ai/server/image-generator"
const m = vi.hoisted(() => ({
    user: "gm",
    publish: vi.fn(),
    read: vi.fn(),
    upload: vi.fn(),
    generate: vi.fn(),
    sdk: vi.fn(),
    consumption: vi.fn(),
    limits: {} as { campaignLimit?: number; campaignUserLimit?: number },
    available: true,
    allowed: true,
    model: "gemini-2.5-flash-image",
}))
vi.mock("@/features/perfix/server/access", () => ({
    resolveAccess: async (userId: string) => ({ userId, allowed: m.allowed }),
    requirePermissions: (account: { allowed: boolean }, permission: string) => {
        expect(permission).toBe("campaigns.play")
        if (!account.allowed) throw Error("Revogado")
    },
}))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: vi.fn() }))
vi.mock("@/features/auth/server/actor", () => ({
    requirePermissionActor: async (key: string) => {
        expect(key).toBe("campaigns.play")
        return { id: m.user, permissions: ["*"] }
    },
}))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: m.publish }))
vi.mock("@/lib/storage/s3", () => ({ getFileObject: m.read, uploadFile: m.upload, deleteFile: vi.fn() }))
vi.mock("@/features/ai/server/settings", () => ({
    loadImageGeneratorSettings: async () => ({ settings: { provider: "openai", model: m.model, instructions: "", defaultAspectRatio: "1:1" } }),
    availabilityOfImageGenerator: async () => ({ available: true }),
    getImageGeneratorSettings: async () => ({
        availability: { available: m.available },
        settings: { provider: m.model.startsWith("gemini") ? "gemini" : "openai", model: m.model, ...m.limits },
    }),
}))
vi.mock("@/features/ai/server/image-generator", () => ({ generateAndStoreDndImage: m.generate }))
vi.mock("@/features/ai/server/memory-block", () => ({ memoryBlock: async () => "" }))
vi.mock("@/lib/ai/consumption", () => ({ recordAiConsumption: m.consumption }))
vi.mock("@/lib/ai/openai", () => ({ createOpenaiProvider: async () => ({ provider: { image: () => ({}) }, currentKeyId: () => "key" }) }))
vi.mock("ai", () => ({ generateImage: m.sdk }))
let db: MongoMemoryReplSet, id: string, a: string, b: string, png: Buffer
const files = new Map<string, { body: Buffer; type: string }>()
beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
    await ensureCampaignIndexes()
    png = await sharp({ create: { width: 60, height: 40, channels: 3, background: "red" } })
        .png()
        .toBuffer()
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await db.stop()
})
beforeEach(async () => {
    vi.clearAllMocks()
    m.user = "gm"
    m.limits = {}
    m.available = true
    m.allowed = true
    m.model = "gemini-2.5-flash-image"
    m.upload.mockImplementation(async (key: string, body: Buffer, type: string) => files.set(key, { body, type }))
    m.read.mockImplementation(async (key: string) => {
        const f = files.get(key)!
        return { contentType: f.type, body: new Response(new Uint8Array(f.body)).body }
    })
    m.generate.mockImplementation(async (input: GenerateDndImageInput) => {
        const job = input.privateGeneration!
        await job.dispatch()
        await job.save({ buffer: png, mimeType: "image/png", durationMs: 2, referencesUsed: 0, responseId: "test" })
    })
    id = String((await CampaignModel.create({ name: "Mesa", ownerId: "gm" }))._id)
    const members = await MemberModel.create(
        ["gm", "A", "B"].map((userId) => ({
            userId,
            campaignId: id,
            role: userId === "gm" ? ("owner" as const) : ("player" as const),
            primaryColor: "#eeeeee",
        })),
    )
    a = String(members[1]._id)
    b = String(members[2]._id)
})
async function call(
    path = "",
    method = "GET",
    body?: unknown,
    rev = 1,
    operation = crypto.randomUUID(),
    mime = "application/json",
    route = mediaRoute,
) {
    const req = new NextRequest("http://localhost/api/campaigns/" + id + "/media/" + path, {
        method,
        body: body instanceof Buffer ? new Uint8Array(body) : JSON.stringify(body),
        headers: { "Content-Type": mime, "If-Match": String(rev), "X-Operation": operation },
    })
    const params = { id, path: path.split("?")[0].split("/").filter(Boolean) }
    return route(req, { params: Promise.resolve(params) })
}
async function data(r: Promise<Response>) {
    const res = await r
    const json = await res.json()
    expect(res.status, JSON.stringify(json)).toBe(200)
    return json.data
}
const upload = async () => String((await data(call("?name=Segredo", "POST", png, 1, undefined, "image/png"))).id)
const sheet = async () =>
    String(
        (await data(call("", "POST", { operation: crypto.randomUUID(), sheet: { name: "Lia" } }, 1, undefined, "application/json", characters)))
            ._id,
    )
const input = { kind: "token", description: "marcador privado", ratio: "1:1", references: [] }
it("repassa 3:2 do POST pelo gerador central até o SDK e conclui a operação", async () => {
    m.model = "gpt-image-1"
    const central = await vi.importActual<typeof import("@/features/ai/server/image-generator")>("@/features/ai/server/image-generator")
    m.generate.mockImplementationOnce(central.generateAndStoreDndImage)
    m.sdk.mockResolvedValueOnce({ image: { uint8Array: png, mediaType: "image/png" }, usage: { totalTokens: 12 }, responses: [] })
    const job = await data(call("generations", "POST", { ...input, ratio: "3:2" }))
    await vi.waitFor(async () => expect(await Jobs.findById(job.id)).toMatchObject({ status: "done", counts: true }))
    expect(m.sdk).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ size: "1536x1024" }))
    expect(m.consumption).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ dedupKey: `campaign-image:${job.id}` }))
    expect((await data(call(`generations/${job.id}`))).assetId).toBeTruthy()
})
it("reutiliza uma associação de token sem duplicar bytes e não deixa apagar a imagem compartilhada", async () => {
    const key = await upload(),
        uploads = m.upload.mock.calls.length
    const token = () => data(call(key + "/token-asset", "POST"))
    expect(await token()).toEqual(await token())
    expect(m.upload.mock.calls).toHaveLength(uploads)
    m.publish.mockRejectedValueOnce(Error("desconectado"))
    await data(call(key + "/shares", "POST", { title: "Pista", recipients: "all" }))
    expect((await call(key, "DELETE")).status).toBe(409)
})
it.each(["fila", "despacho", "publicação"])("revalida Perfix na etapa de %s mesmo com vínculo ativo", async (stage) => {
    const ref = await upload()
    if (stage === "fila") m.allowed = false
    m.generate.mockImplementation(async ({ privateGeneration: job }: GenerateDndImageInput) => {
        if (stage === "despacho") m.allowed = false
        await job!.dispatch()
        m.allowed = false
        await job!.save({ buffer: png, mimeType: "image/png", durationMs: 2, referencesUsed: 1 })
    })
    const job = await data(call("generations", "POST", { ...input, references: [ref] }))
    await vi.waitFor(async () => expect(await Jobs.findById(job.id)).toMatchObject({ status: "failed", counts: stage === "publicação" }))
    if (stage === "fila") expect(m.read).not.toHaveBeenCalled()
    expect(await Assets.exists({ generationId: job.id, status: "ready" })).toBeNull()
})
it.each([
    ["gpt-image-1", ["1:1", "3:2", "2:3"]],
    ["dall-e-3", ["1:1"]],
] as const)("limita opções e reservas para %s", async (model, ratios) => {
    m.model = model
    expect((await data(call("generator"))).ratios).toEqual(ratios)
    expect((await call("generations", "POST", { ...input, ratio: "16:9" })).status).toBe(409)
    expect(await Jobs.countDocuments({ campaignId: id })).toBe(0)
})
it("não conta o pedido que falha antes do despacho e mantém a autoria do mestre no retrato alheio", async () => {
    m.user = "A"
    const target = await sheet()
    m.user = "gm"
    m.generate.mockRejectedValueOnce(Error("antes de enviar"))
    const j = await data(call("generations", "POST", { ...input, kind: "characters", target }))
    await vi.waitFor(async () => expect(await Jobs.findById(j.id)).toMatchObject({ status: "failed", counts: false, createdBy: "gm" }))
    expect(m.generate.mock.calls[0][0].userId).toBe("gm")
    m.user = "A"
    expect((await call("generations/" + j.id)).status).toBe(404)
})
it("isola originais, miniaturas, metadados, preparação e gerações entre campanhas", async () => {
    const key = await upload(),
        row = await Assets.findById(key)
    expect(isPrivateUploadKey(row!.key)).toBe(true)
    expect(await data(call("?q=seg&kind=image&origin=upload"))).toMatchObject({ items: [{ name: "Segredo" }] })
    m.user = "A"
    for (const path of [key, key + "/thumbnail", key + "/file"]) expect((await call(path)).status).toBe(404)
    expect((await data(call())).items).toHaveLength(0)
    expect((await call("generations", "POST", input)).status).toBe(403)
    expect((await call("generations", "POST", { ...input, kind: "npcs", target: key })).status).toBe(403)
    m.user = "admin"
    expect((await call()).status).toBe(404)
    m.user = "gm"
    id = String((await CampaignModel.create({ name: "Outra", ownerId: "gm" }))._id)
    await MemberModel.create({ campaignId: id, userId: "gm", role: "owner", primaryColor: "#ffffff" })
    expect((await call(key + "/file")).status).toBe(404)
})
it("recusa MIME falso, HTML, bytes inválidos e arquivos grandes; mantém documentos sem IA", async () => {
    m.available = false
    expect((await data(call("generator"))).available).toBe(false)
    for (const [mime, bytes] of [
        ["text/html", Buffer.from("<script>")],
        ["application/pdf", png],
        ["image/png", Buffer.from("abc")],
        ["text/plain", Buffer.from([255])],
        ["text/plain", Buffer.alloc(1048577)],
    ] as const)
        expect((await call("?name=Carta", "POST", bytes, 1, undefined, mime)).status).toBe(415)
    const { id: key } = await data(call("?name=Carta", "POST", Buffer.from("Olá"), 1, undefined, "text/plain"))
    expect(await (await call(key + "/file")).text()).toBe("Olá")
    await data(call(key, "PATCH", { name: "Novo" }))
    expect((await call(key, "DELETE")).status).toBe(409)
    await data(call(key, "DELETE", undefined, 2))
    expect((await call(key)).status).toBe(404)
    await CampaignModel.updateOne({ _id: id }, { status: "archived" })
    expect((await call()).status).toBe(200)
    expect((await call("?name=Carta", "POST")).status).toBe(409)
})
it("entrega só a A, sem nome privado; revalida durante leitura; não concede uso ou restaura na reentrada", async () => {
    const key = await upload(),
        sent = vi.fn()
    const disconnected = () => {
        throw new Error("Sala desconectada")
    }
    presentations.add(disconnected)
    presentations.add(sent)
    try {
        await data(call(key + "/shares", "POST", { title: "Carta", recipients: [a] }))
        expect(sent).toHaveBeenCalledOnce()
    } finally {
        presentations.delete(sent)
        presentations.delete(disconnected)
    }
    const message = sent.mock.calls[0][1]
    expect(Object.keys(message).sort()).toEqual(["presentationId", "revision", "shareId", "type"])
    const path = "shares/" + message.shareId
    m.user = "B"
    expect((await call(key + "/file")).status).toBe(404)
    expect((await data(call("shares"))).items).toEqual([])
    m.user = "A"
    const shared = await data(call(path))
    expect(shared.name).toBe("Carta")
    expect(JSON.stringify(shared)).not.toMatch(/Segredo|recipients|storageKey/)
    const file = await call(key + "/file")
    expect(file.headers.get("cache-control")).toBe("private, no-store")
    expect(file.headers.get("x-content-type-options")).toBe("nosniff")
    const target = await sheet()
    expect((await call("generations", "POST", { ...input, kind: "characters", target, references: [key] })).status).toBe(404)
    m.read.mockImplementationOnce(async () => {
        await Shares.updateOne({ _id: message.shareId }, { recipients: [] })
        return { body: new Response("privado").body }
    })
    expect((await call(key + "/thumbnail")).status).toBe(404)
    m.user = "gm"
    await data(call(path, "PATCH", { title: "Nova", recipients: "all" }))
    expect((await Shares.findById(message.shareId))?.recipients).toEqual(expect.arrayContaining([a, b]))
    await removeMember(id, "gm", a)
    await MemberModel.updateOne({ _id: a }, { status: "joined" })
    m.user = "A"
    expect((await call(key + "/file")).status).toBe(404)
    m.user = "gm"
    await data(call(path, "DELETE", undefined, 3))
    m.user = "B"
    expect((await call(key + "/file")).status).toBe(404)
})
it("aplica uma variante só após confirmação e valida revisão e propriedade", async () => {
    m.user = "A"
    const target = await sheet(),
        key = await upload(),
        choice = { assetId: key, framing: { scale: 2, offsetX: 0, offsetY: 0 } }
    const apply = (revision: number) => call(target + "/portrait", "POST", choice, revision, undefined, "application/json", characters)
    expect((await Characters.findById(target))?.portraitKey).toBeFalsy()
    m.user = "B"
    expect((await apply(1)).status).toBe(404)
    expect((await call("generations", "POST", { ...input, kind: "characters", target })).status).toBe(404)
    m.user = "A"
    await data(apply(1))
    expect((await apply(1)).status).toBe(409)
    const doc = await Characters.findById(target)
    expect(doc?.portraitAsset).toBe(key)
    expect(await sharp(files.get(doc!.portraitKey!)!.body).metadata()).toMatchObject({ width: 20, height: 20 })
    expect((await call(key, "DELETE")).status).toBe(409)
    await data(call(target, "DELETE", undefined, 2, undefined, "application/json", characters))
    await data(call(key, "DELETE"))
})
it.each([
    ["zerados", { campaignLimit: 0, campaignUserLimit: 0 }],
    ["mistos", { campaignLimit: 0, campaignUserLimit: 5 }],
    ["esgotados", { campaignLimit: 10, campaignUserLimit: 10 }],
    ["ausentes", {}],
])("limites antigos %s não bloqueiam depois de 12 imagens no dia", async (_, limits) => {
    m.limits = limits
    const member = String((await MemberModel.findOne({ campaignId: id, userId: "gm" }).orFail())._id)
    await Jobs.insertMany(Array.from({ length: 12 }, (_, i) => ({ campaignId: id, createdBy: "gm", memberId: member, operation: `antes-${i}`, request: "{}", status: "done", counts: true })))
    const generator = await data(call("generator"))
    expect(generator.available).toBe(true)
    expect(generator).not.toHaveProperty("remaining")
    expect(generator).not.toHaveProperty("next")
    const job = await data(call("generations", "POST", input))
    await vi.waitFor(async () => expect((await Jobs.findById(job.id))?.status).toBe("done"))
})
it("marca a recusa por limite do provedor sem expor a mensagem", async () => {
    m.generate.mockImplementationOnce(async ({ privateGeneration: job }: GenerateDndImageInput) => {
        await job!.dispatch()
        throw Object.assign(Error("conta-privada"), { status: 429 })
    })
    const job = await data(call("generations", "POST", input))
    await vi.waitFor(async () => expect(await Jobs.findById(job.id)).toMatchObject({ status: "failed", cause: "limit", counts: true }))
    const read = await data(call(`generations/${job.id}`))
    expect(read).toMatchObject({ status: "failed", cause: "limit" })
    expect(JSON.stringify(read)).not.toContain("conta-privada")
})
it("guarda a causa de cada falha e permite contar as do provedor sem ler mensagens", async () => {
    type Send = NonNullable<GenerateDndImageInput["privateGeneration"]>
    const image = { buffer: png, mimeType: "image/png", durationMs: 2, referencesUsed: 0 }
    const { AiProviderError } = await import("@/lib/ai/errors")
    const { GeneratedImageTooLargeError } = await vi.importActual<typeof import("@/features/ai/server/image-generator")>("@/features/ai/server/image-generator")
    const cases: [string, boolean, (job: Send) => Promise<unknown>][] = [
        ["provider", true, async (job) => (await job.dispatch(), Promise.reject(new AiProviderError("HTTP 503 conta-privada")))],
        ["provider", true, async (job) => (await job.dispatch(), Promise.reject(new TypeError("fetch failed conta-privada")))],
        ["limit", true, async (job) => (await job.dispatch(), Promise.reject(new AiProviderError("HTTP 429 conta-privada")))],
        ["config", false, () => Promise.reject(new AiProviderError("chave não configurada conta-privada"))],
        ["local", false, () => Promise.reject(Error("conta-privada"))],
        // O armazenamento também pode responder 429: não é limite do provedor de IA.
        ["local", true, async (job) => (await job.dispatch(), m.upload.mockRejectedValueOnce(Object.assign(Error("conta-privada"), { status: 429 })), job.save(image))],
        // O gerador real recusa a imagem antes de chamar `save`.
        ["oversize", true, async (job) => (await job.dispatch(), Promise.reject(new GeneratedImageTooLargeError()))],
        ["local", true, async (job) => (await job.dispatch(), Promise.reject(new DomainError(409, "Outra recusa nossa.")))],
    ]
    for (const [cause, counts, fail] of cases) {
        m.generate.mockImplementationOnce(({ privateGeneration: job }: GenerateDndImageInput) => fail(job!))
        const { id: key } = await data(call("generations", "POST", input))
        await vi.waitFor(async () => expect(await Jobs.findById(key)).toMatchObject({ status: "failed", cause, counts }))
        const read = await data(call(`generations/${key}`))
        expect(read).toMatchObject({ cause })
        expect(JSON.stringify(read)).not.toContain("conta-privada")
    }
    m.available = false
    const queued = await Jobs.create({ campaignId: id, createdBy: "gm", memberId: String((await MemberModel.findOne({ campaignId: id, userId: "gm" }).orFail())._id), operation: "desligado", request: JSON.stringify(input), status: "queued" })
    await call("generations")
    await vi.waitFor(async () => expect(await Jobs.findById(queued._id)).toMatchObject({ status: "failed", cause: "config", counts: false }))
    await Jobs.create({ campaignId: id, createdBy: "gm", memberId: queued.memberId, operation: "caiu", request: JSON.stringify(input), status: "running", dispatched: true, startedAt: new Date(0) })
    await data(call("generations"))
    const totals = await Jobs.aggregate([{ $match: { campaignId: id, status: "failed", createdAt: { $gte: new Date(Date.now() - 86400000) } } }, { $group: { _id: "$cause", total: { $sum: 1 } } }])
    expect(Object.fromEntries(totals.map((row) => [row._id, row.total]))).toEqual({ provider: 2, limit: 1, config: 2, oversize: 1, local: 3, interrupted: 1 })
})
it("deduplica o mesmo UUID, sem devolver prompt nem chave, e aceita pedidos simultâneos", async () => {
    const operation = crypto.randomUUID(),
        send = () => call("generations", "POST", input, 1, operation)
    const [first, second] = await Promise.all([data(send()), data(send())])
    expect(first.id).toBe(second.id)
    expect(JSON.stringify(first)).not.toContain(input.description)
    await vi.waitFor(async () => expect((await Jobs.findById(first.id))?.status).toBe("done"))
    expect(m.generate).toHaveBeenCalledOnce()
    expect(m.generate.mock.calls[0][0]).toMatchObject({
        userId: "gm",
        consumptionSubject: id + "/" + first.id,
        privateGeneration: { dedupKey: "campaign-image:" + first.id },
    })
    expect((await call("generations", "POST", { ...input, description: "outra" }, 1, operation)).status).toBe(409)
    const { assetId } = await data(call(`generations/${first.id}`))
    await data(call(assetId, "DELETE"))
    expect((await data(send())).assetId).toBeUndefined()
    expect(m.generate).toHaveBeenCalledOnce()
    const race = await Promise.all([call("generations", "POST", input), call("generations", "POST", input)])
    expect(race.map((r) => r.status).sort()).toEqual([200, 200])
    await vi.waitFor(async () => expect(await Jobs.countDocuments({ campaignId: id, status: "done" })).toBe(3))
})
it("conserva consumo após falha de storage e não repete chamadas interrompidas", async () => {
    m.upload.mockRejectedValueOnce(Error("SEGREDO"))
    const j = await data(call("generations", "POST", input))
    await vi.waitFor(async () => expect(await Jobs.findById(j.id)).toMatchObject({ status: "failed", counts: true }))
    await Jobs.updateOne({ _id: j.id }, { status: "running", startedAt: new Date(0) })
    const history = await data(call("generations"))
    expect(history[0].status).toBe("failed")
    expect(JSON.stringify(history)).not.toContain("SEGREDO")
    expect(m.generate).toHaveBeenCalledOnce()
})
it("recusa uma referência removida entre a leitura e o despacho", async () => {
    const ref = await upload()
    m.generate.mockImplementationOnce(async (request: GenerateDndImageInput) => {
        await Assets.updateOne({ _id: ref }, { status: "cleanup" })
        await request.privateGeneration!.dispatch()
    })
    const job = await data(call("generations", "POST", { ...input, references: [ref] }))
    await vi.waitFor(async () => expect(await Jobs.findById(job.id)).toMatchObject({ status: "failed", counts: false }))
    expect(m.generate.mock.calls[0][0].referenceImages).toHaveLength(1)
})
it("não publica geração quando o solicitante saiu enquanto o provedor trabalhava", async () => {
    m.user = "A"
    const target = await sheet()
    m.generate.mockImplementationOnce(async (request: GenerateDndImageInput) => {
        await request.privateGeneration!.dispatch()
        await removeMember(id, "gm", a)
        await request.privateGeneration!.save({ buffer: png, mimeType: "image/png", durationMs: 2, referencesUsed: 0 })
    })
    const job = await data(call("generations", "POST", { ...input, kind: "characters", target }))
    await vi.waitFor(async () => expect(await Jobs.findById(job.id)).toMatchObject({ status: "failed", counts: true }))
    expect(await Assets.exists({ generationId: job.id, status: "ready" })).toBeNull()
    expect((await call(`generations/${job.id}`)).status).toBe(404)
})
