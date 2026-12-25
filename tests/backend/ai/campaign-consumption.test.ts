import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryServer } from "mongodb-memory-server"
import "@/lib/integrations/runtime"
import { recordAiConsumption } from "@/lib/ai/consumption"
import { AiConsumption } from "@/lib/db/models/AiConsumption"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { collect, published } from "../telemetry/signals"

vi.mock("@/lib/db", async (original) => ({ ...(await original<object>()), dbConnect: vi.fn(async () => {}) }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: vi.fn(), publishAppEvent: vi.fn() }))

let mongo: MongoMemoryServer
beforeAll(async () => {
    mongo = await MongoMemoryServer.create()
    await mongoose.connect(mongo.getUri())
    await AiConsumption.init()
})
afterAll(async () => {
    await mongoose.disconnect()
    await mongo.stop()
})
beforeEach(collect)

const entry = { provider: "openai", origin: "campaign-session-analysis", model: "m", inputTokens: 1, outputTokens: 1, totalTokens: 2, costUsd: 0.25 } as const
const charged = (area: string) => published("dndicas_campaign_ai_cost_usd_total", { area, kind: "charged" })
const unknown = (area: string) => published("dndicas_campaign_ai_unknown_cost_total", { area })

it("soma só a cobrança que entrou no registro: a chave repetida não conta outra vez (DND-108)", async () => {
    await recordAiConsumption({ ...entry, dedupKey: "a" })
    await vi.waitFor(async () => expect(Date.now()).toBeGreaterThan((await AiConsumption.findOne({ dedupKey: "a" }))!.createdAt.getTime()))
    await recordAiConsumption({ ...entry, dedupKey: "a" })
    await recordAiConsumption({ ...entry, dedupKey: "b", costUsd: null })
    expect(await AiConsumption.countDocuments()).toBe(2)
    expect(charged("analysis")).toBe(0.25)
    expect(unknown("analysis")).toBe(1)
})

it("a gravação que falhou não conta, e a geração segue (DND-108)", async () => {
    const before = [charged("image"), unknown("image")]
    const write = vi.spyOn(AiConsumption, "updateOne").mockRejectedValue(new Error("banco fora"))
    await expect(recordAiConsumption({ ...entry, origin: "campaign-image", dedupKey: "c" })).resolves.toBeUndefined()
    write.mockRestore()
    const read = vi.spyOn(AiConsumption, "findOne").mockImplementation(() => {
        throw new Error("banco fora")
    })
    await expect(recordAiConsumption({ ...entry, origin: "campaign-image", dedupKey: "d" })).resolves.toBeUndefined()
    read.mockRestore()
    expect([charged("image"), unknown("image")]).toEqual(before)
})

it("consumo de outra área ou com a coleta desligada não faz a leitura extra (DND-108)", async () => {
    const read = vi.spyOn(AiConsumption, "findOne")
    await recordAiConsumption({ ...entry, origin: "maddox-narration", dedupKey: "e" })
    telemetry.configure({ enabled: false })
    await recordAiConsumption({ ...entry, dedupKey: "f" })
    expect(read).not.toHaveBeenCalled()
    read.mockRestore()
})
