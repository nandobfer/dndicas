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
const tokens = (kind: string) => published("dndicas_campaign_ai_tokens_total", { area: "analysis", kind })
const unknown = (area: string) => published("dndicas_campaign_ai_unknown_cost_total", { area })

it("soma só a cobrança que entrou no registro: a chave repetida não conta outra vez (DND-108)", async () => {
    await recordAiConsumption({ ...entry, dedupKey: "a" })
    await recordAiConsumption({ ...entry, dedupKey: "a" })
    await recordAiConsumption({ ...entry, dedupKey: "b", costUsd: null })
    expect(await AiConsumption.countDocuments()).toBe(2)
    expect(charged("analysis")).toBe(0.25)
    expect(unknown("analysis")).toBe(1)
    expect([tokens("input"), tokens("output")]).toEqual([2, 2])
})

it("duas chamadas simultâneas com a mesma chave, no mesmo milissegundo, contam uma vez (DND-108)", async () => {
    const before = charged("analysis")
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
        await Promise.all(Array.from({ length: 5 }, () => recordAiConsumption({ ...entry, dedupKey: "ao-mesmo-tempo" })))
    } finally {
        vi.useRealTimers()
    }
    expect(await AiConsumption.countDocuments({ dedupKey: "ao-mesmo-tempo" })).toBe(1)
    expect(charged("analysis")).toBe(before + 0.25)
})

it("a gravação que falhou não conta, e a geração segue (DND-108)", async () => {
    const before = [charged("image"), unknown("image")]
    const write = vi.spyOn(AiConsumption, "updateOne").mockRejectedValue(new Error("banco fora"))
    await expect(recordAiConsumption({ ...entry, origin: "campaign-image", dedupKey: "c" })).resolves.toBeUndefined()
    write.mockRestore()
    expect([charged("image"), unknown("image")]).toEqual(before)
})

it("o consumo de outra área entra no registro e não na coleta de Campanhas (DND-108)", async () => {
    const before = telemetry.render()
    await recordAiConsumption({ ...entry, origin: "maddox-narration", dedupKey: "e" })
    expect(await AiConsumption.countDocuments({ dedupKey: "e" })).toBe(1)
    expect(telemetry.render()).toBe(before)
})
