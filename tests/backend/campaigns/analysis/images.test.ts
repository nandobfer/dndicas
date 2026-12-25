import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import sharp from "sharp"
import type { GenerateDndImageInput } from "@/features/ai/server/image-generator"
import { defaults } from "@/features/ai/session-analysis"
import { Assets, Jobs } from "@/features/campaigns/models/media"
import { analyses, analysisIndexes, items, stages, versions } from "@/features/campaigns/models/session-analysis"
import { releaseImageQuotaWaits } from "@/lib/db/migrations/release-image-quota-waits"
import { ensureCampaignIndexes } from "@/lib/db/migrations/ensure-campaign-indexes"
import { retryAnalysis } from "@/features/campaigns/server/analysis/commands"
import { analysisImage, commandImage, readReferences } from "@/features/campaigns/server/analysis/image-commands"
import { matchReferences } from "@/features/campaigns/server/analysis/images"
import { readAnalysis } from "@/features/campaigns/server/analysis/queries"
import { holdAnalysisWorker, queueAnalysis, sweepAnalyses } from "@/features/campaigns/server/analysis/worker"
import { AiConsumption } from "@/lib/db/models/AiConsumption"
import { answerFor, op, resetWorld, seedSession, stageOf, type World } from "./fixture"

const mock = vi.hoisted(() => ({ text: vi.fn(), image: vi.fn(), notify: vi.fn(), automatic: 3, available: true, files: new Map<string, { body: Buffer; type: string }>() }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: vi.fn(async () => {}) }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: mock.notify }))
vi.mock("@/features/campaigns/server/table-realtime", () => ({ authorizedUsers: async () => ["a", "b", "c"] }))
vi.mock("@/features/campaigns/server/dto", () => ({ userLabels: async () => new Map() }))
vi.mock("@/features/perfix/server/access", () => ({ resolveAccess: async () => ({}), requirePermissions: () => {} }))
vi.mock("@/lib/ai/stream", () => ({ generateAiText: mock.text }))
vi.mock("@/lib/storage/s3", () => ({
    uploadFile: async (key: string, body: Buffer, type: string) => void mock.files.set(key, { body, type }),
    deleteFile: vi.fn(),
    getFileObject: async (key: string) => {
        const file = mock.files.get(key)!
        return { contentType: file.type, body: new Response(new Uint8Array(file.body)).body }
    },
}))
vi.mock("@/features/ai/server/settings", () => ({
    getImageGeneratorSettings: async () => ({ availability: { available: mock.available }, settings: { provider: "gemini", model: "gemini-2.5-flash-image", campaignLimit: 0, campaignUserLimit: 0 } }),
}))
vi.mock("@/features/ai/server/image-generator", () => ({ generateAndStoreDndImage: mock.image }))
vi.mock("@/features/ai/server/session-analysis", () => ({
    loadSessionAnalysis: async () => ({ settings: { ...defaults, attempts: 2, automaticImages: mock.automatic, analysis: { ...defaults.analysis, enabled: true, provider: "openai", model: "m" } }, isDefault: false, updatedAt: null }),
    analysisAvailability: async () => ({ available: true, reason: null }),
}))

let repl: MongoMemoryReplSet, world: World, png: Buffer
const success = async (input: GenerateDndImageInput) => {
    await input.privateGeneration!.dispatch()
    await input.privateGeneration!.save({ buffer: png, mimeType: "image/png", durationMs: 2, referencesUsed: 0, responseId: op() } as never)
}
/** Passadas da fila, esperando os jobs de imagem que correm em segundo plano. */
async function drain(times = 4) {
    for (let i = 0; i < times; i++) {
        await sweepAnalyses({ schedule: false })
        await vi.waitFor(async () => expect(await Jobs.countDocuments({ status: { $in: ["queued", "running", "saving"] } })).toBe(0))
        await Jobs.updateMany({ completedAt: { $exists: true } }, { completedAt: new Date(0) })
        await stages().updateMany({}, { $set: { next: 0 } })
        await analyses().updateMany({}, { $set: { next: 0 } })
    }
}
const analyze = async () => {
    await queueAnalysis(await seedSession(world))
    await drain()
}
const highlight = async (title = "A queda da ponte") => (await items().findOne({ group: "highlight", "machine.title": title }))!
const stage = async (title?: string) => stages().findOne({ key: `image:${(await highlight(title))._id}` })
const base = async (title?: string) => {
    const item = await highlight(title)
    return { operation: op(), item: item._id, revision: item.revision }
}
const upload = async (campaignId = world.campaignId) => {
    const key = `up/${op()}`
    mock.files.set(key, { body: png, type: "image/png" })
    return String((await Assets.create({ campaignId, memberId: world.members.a, createdBy: "a", name: "Mapa", mime: "image/png", size: png.length, key, thumbnail: key, origin: "upload", status: "ready" }))._id)
}

beforeAll(async () => {
    holdAnalysisWorker(true)
    repl = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(repl.getUri())
    await ensureCampaignIndexes()
    await analysisIndexes()
    png = await sharp({ create: { width: 64, height: 36, channels: 3, background: "red" } }).png().toBuffer()
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await repl?.stop()
})
beforeEach(async () => {
    vi.clearAllMocks()
    Object.assign(mock, { automatic: 3, available: true })
    mock.files.clear()
    mock.text.mockImplementation(async ({ prompt }: { prompt: string }) => ({ text: answerFor(prompt), usage: { inputTokens: 1, outputTokens: 1 }, durationMs: 1 }))
    mock.image.mockImplementation(success)
    await Promise.all([Jobs.deleteMany({}), Assets.deleteMany({})])
    world = await resetWorld()
    mock.files.set("retrato", { body: png, type: "image/png" })
    await mongoose.connection.collection("campaign_characters").updateOne({ memberId: world.members.b }, { $set: { portraitKey: "retrato" } })
})

describe("geração automática", () => {
    it("ilustra os destaques com o retrato de quem aparece e não repete ao retomar", async () => {
        await analyze()
        expect((await analyses().findOne({ _id: "s1" }))!.status).toBe("review")
        expect(mock.image).toHaveBeenCalledTimes(2)
        const bridge = await highlight()
        expect(bridge.image).toMatchObject({ generation: 1, ratio: "16:9", references: [`character:${world.characters.b}`], assetId: expect.any(String) })
        const request = mock.image.mock.calls.map(([input]) => input).find((input) => input.prompt.includes("Garrick"))
        expect(request).toMatchObject({ userId: "a", consumptionOrigin: "campaign-image" })
        expect(request.referenceImages).toHaveLength(1)
        expect(await Jobs.distinct("operation")).toContain(`analysis:s1:${bridge._id}:1`)

        // Queda antes de registrar o resultado: a etapa volta e encontra a imagem pronta.
        await stages().updateOne({ key: `image:${bridge._id}` }, { $set: { state: "pending", next: 0 } })
        await items().updateOne({ _id: bridge._id }, { $unset: { "image.assetId": 1 } })
        await drain(1)
        expect((await highlight()).image!.assetId).toBe(bridge.image!.assetId)
        expect(mock.image).toHaveBeenCalledTimes(2)
    })

    it("sem valor cobrado, mostra o custo de tabela da ilustração, e não custo desconhecido (DND-108)", async () => {
        await analyze()
        const bridge = await highlight()
        const job = (await Jobs.findOne({ operation: `analysis:s1:${bridge._id}:1` }).lean())!
        await AiConsumption.collection.insertOne({ dedupKey: `campaign-image:${job._id}`, inputTokens: 10, outputTokens: 20, costUsd: null, listCost: { usd: 0.04 } })
        await stages().updateOne({ key: `image:${bridge._id}` }, { $set: { state: "pending", next: 0 } })
        await drain(1)
        expect((await stage())!.usage).toEqual({ input: 10, output: 20, cost: 0.04 })
    })

    it("respeita o máximo automático da sessão", async () => {
        mock.automatic = 1
        await analyze()
        expect(mock.image).toHaveBeenCalledTimes(1)
        expect((await highlight("O portão")).image).toBeUndefined()
    })

    it("a espera antiga por cota termina como falha, sem gerar sozinha, e o mestre pede de novo", async () => {
        mock.automatic = 1
        await analyze()
        const { _id } = (await stage())!
        const old = { state: "pending", code: "quota", next: Date.now() + 86400000 } as never
        await stages().updateOne({ _id }, { $set: old })
        expect((await releaseImageQuotaWaits()).illustrations).toBe(1)
        expect((await releaseImageQuotaWaits()).illustrations).toBe(0)
        await drain(2)
        expect(await stages().findOne({ _id })).toMatchObject({ state: "failed", code: "stopped" })
        expect(mock.image).toHaveBeenCalledTimes(1)

        await commandImage(world.campaignId, "a", "s1", { ...(await base()), kind: "generate", description: "Outra", references: [], ratio: "16:9" })
        await drain(2)
        expect(await stages().findOne({ _id })).toMatchObject({ state: "done" })
        expect(mock.image).toHaveBeenCalledTimes(2)
    })
})

describe("falhas", () => {
    beforeEach(() => {
        mock.automatic = 1
    })

    it("antes do envio ao provedor, repete sozinha no mesmo job", async () => {
        mock.image.mockRejectedValueOnce(new Error("rede"))
        await analyze()
        expect(mock.image).toHaveBeenCalledTimes(2)
        expect(await Jobs.countDocuments()).toBe(1)
        expect(await stage()).toMatchObject({ state: "done" })
    })

    it("depois do envio, só repete com o clique do mestre e em outra geração", async () => {
        mock.image.mockImplementationOnce(async (input: GenerateDndImageInput) => {
            await input.privateGeneration!.dispatch()
            throw new Error("sk-SEGREDO")
        })
        await analyze()
        expect(mock.image).toHaveBeenCalledTimes(1)
        expect(await stage()).toMatchObject({ state: "failed", code: "dispatched" })
        const dto = await readAnalysis(world.campaignId, "a", "s1")
        expect(dto.stages!.find((s) => s.code === "dispatched")).toMatchObject({ retrying: false })
        expect(JSON.stringify(dto)).not.toContain("SEGREDO")

        const input = { ...(await base()), kind: "retry" as const }
        const first = await commandImage(world.campaignId, "a", "s1", input)
        expect(await commandImage(world.campaignId, "a", "s1", input)).toEqual(first)
        await drain(2)
        expect(mock.image).toHaveBeenCalledTimes(2)
        expect((await highlight()).image).toMatchObject({ generation: 2, assetId: expect.any(String) })
    })
})

it("recuperar o resumo refaz os destaques sem perder nem repetir a ilustração pronta", async () => {
    mock.automatic = 1
    mock.text.mockImplementation(async ({ prompt }: { prompt: string }) => {
        if (stageOf(prompt) === "recap") throw new Error("fora do ar")
        return { text: answerFor(prompt), usage: {}, durationMs: 1 }
    })
    await analyze()
    const before = await highlight()
    expect(before.image!.assetId).toEqual(expect.any(String))
    mock.text.mockImplementation(async ({ prompt }: { prompt: string }) => ({ text: answerFor(prompt).replace("Garrick salta", "Garrick corre"), usage: {}, durationMs: 1 }))
    await retryAnalysis(world.campaignId, "a", "s1", { operation: op(), revision: (await analyses().findOne({ _id: "s1" }))!.revision, stage: "recap" })
    await drain()
    expect((await analyses().findOne({ _id: "s1" }))!.status).toBe("review")
    expect(await highlight()).toEqual(before)
    expect(await items().countDocuments({ group: "highlight" })).toBe(2)
    expect(mock.image).toHaveBeenCalledTimes(1)
})

describe("comandos do mestre", () => {
    beforeEach(() => {
        mock.automatic = 0
    })

    it("gera outra versão mantendo a imagem atual até a nova ficar pronta", async () => {
        await analyze()
        expect(mock.image).not.toHaveBeenCalled()
        const assetId = await upload()
        await commandImage(world.campaignId, "a", "s1", { ...(await base()), kind: "library", assetId })
        await commandImage(world.campaignId, "a", "s1", { ...(await base()), kind: "generate", description: "A ponte ao entardecer", references: [], ratio: "1:1" })
        expect((await highlight()).image).toMatchObject({ assetId, generation: 2 })
        await drain(2)
        const image = (await highlight()).image!
        expect(image.assetId).not.toBe(assetId)
        expect(mock.image.mock.calls[0]![0].prompt).toContain("ao entardecer")
    })

    it("recusa jogador, revisão antiga e material de outra campanha", async () => {
        await analyze()
        const generate = { kind: "generate" as const, description: "Cena", references: [] as string[], ratio: "1:1" as const }
        await expect(commandImage(world.campaignId, "b", "s1", { ...(await base()), ...generate })).rejects.toMatchObject({ status: 403 })
        await expect(commandImage(world.campaignId, "a", "s1", { ...(await base()), ...generate, revision: 99 })).rejects.toMatchObject({ status: 409 })
        const foreign = await upload(String(new mongoose.Types.ObjectId()))
        await expect(commandImage(world.campaignId, "a", "s1", { ...(await base()), ...generate, references: [foreign] })).rejects.toMatchObject({ status: 404 })
        await expect(commandImage(world.campaignId, "a", "s1", { ...(await base()), kind: "library", assetId: foreign })).rejects.toMatchObject({ status: 404 })
        await expect(readReferences(world.campaignId, "b", "s1")).rejects.toMatchObject({ status: 403 })
        expect(await readReferences(world.campaignId, "a", "s1")).toEqual([{ id: `character:${world.characters.b}`, name: "Garrick", kind: "character" }])
    })
})

describe("entrega do arquivo", () => {
    it("o jogador só abre a imagem de um destaque publicado que ele pode ver", async () => {
        await analyze()
        const item = await highlight()
        const open = (user: string) => analysisImage(world.campaignId, async () => user, "s1", item._id, item.image!.assetId!, true)
        expect((await open("a")).status).toBe(200)
        await expect(open("b")).rejects.toMatchObject({ status: 404 })

        await versions().insertOne({
            _id: "s1:1",
            session: "s1",
            campaignId: world.campaignId,
            version: 1,
            publishedAt: Date.now(),
            publishedBy: "a",
            title: "Sessão",
            items: [{ _id: item._id, group: "highlight", section: "scene", order: 0, evidence: [], visibility: { mode: "members", memberIds: [world.members.b] }, content: {}, image: { assetId: item.image!.assetId! } }],
        })
        await analyses().updateOne({ _id: "s1" }, { $set: { published: 1 } })
        expect((await open("b")).status).toBe(200)
        await expect(open("c")).rejects.toMatchObject({ status: 404 })

        // Trocada no rascunho e fora do ar: só o mestre ainda abre a da versão antiga.
        await items().updateOne({ _id: item._id }, { $set: { "image.assetId": await upload() } })
        await analyses().updateOne({ _id: "s1" }, { $set: { published: 0 } })
        expect((await open("a")).status).toBe(200)
        await expect(open("b")).rejects.toMatchObject({ status: 404 })
    })
})

it("um nome repetido não escolhe referência; o mesmo local usa a primeira imagem", () => {
    const options = [
        { id: "npc:1", name: "Guarda", kind: "npc" as const },
        { id: "npc:2", name: "guarda", kind: "npc" as const },
        { id: "3", name: "Torre", kind: "location" as const },
        { id: "4", name: "Torre", kind: "location" as const },
    ]
    expect(matchReferences(["Guarda", "torre"], options)).toEqual(["3"])
})
