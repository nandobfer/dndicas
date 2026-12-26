import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { Types } from "mongoose"

/**
 * Turno do Agente Opex com o custo informado pelo provedor (OpenCode Go): o `finish-step` de cada passo traz o custo,
 * o runner soma e grava no consumo, e a chave de conversa da sessão chega ao `prepareModel` (x-opencode-session).
 */

const mocks = vi.hoisted(() => ({
    prepareModel: vi.fn(),
    streamText: vi.fn(),
    recordAiConsumption: vi.fn(async () => undefined),
    findOneAndUpdate: vi.fn(),
    messageCreate: vi.fn(),
    count: vi.fn(),
    counted: new Set<string>(),
}))

vi.mock("@/features/campaigns/server/telemetry", async (original) => ({
    ...(await original<object>()),
    countCampaign: mocks.count,
    // O banco guarda o primeiro desfecho de cada pedido.
    firstOutcome: async (scope: string, campaignId: string, operation: string) => !mocks.counted.has(`${scope}:${campaignId}:${operation}`) && Boolean(mocks.counted.add(`${scope}:${campaignId}:${operation}`)),
}))

vi.mock("ai", () => ({ streamText: mocks.streamText, isLoopFinished: () => () => false }))
vi.mock("@/lib/ai/stream", () => ({
    prepareModel: mocks.prepareModel,
    samplingOptions: () => ({}),
    describeAiError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}))
vi.mock("@/lib/ai/consumption", () => ({ recordAiConsumption: mocks.recordAiConsumption }))
vi.mock("@/lib/db/models/Opex", () => ({
    OpexSession: { findOneAndUpdate: (...args: unknown[]) => ({ lean: async () => mocks.findOneAndUpdate(...args) }), updateOne: vi.fn(async () => undefined) },
    OpexMessage: {
        create: mocks.messageCreate,
        find: () => ({ sort: () => ({ select: () => ({ lean: async () => [] }) }) }),
    },
}))
vi.mock("@/features/opex-agent/server/sessions", () => ({
    opexDb: vi.fn(async () => undefined),
    loadSession: vi.fn(async () => ({ summary: "" })),
    loadSessionRaw: vi.fn(),
    publishSessionUpdated: vi.fn(async () => undefined),
    toMessageDto: (doc: { _id: Types.ObjectId }) => ({ id: String(doc._id) }),
    anonymousExpiry: vi.fn(),
}))
vi.mock("@/features/opex-agent/server/settings", () => ({
    loadOpexSettings: vi.fn(async () => ({
        settings: {
            instructions: "",
            disabledTools: [],
            confirmationOverrides: {},
            files: {},
            anonymous: { enabled: false },
            main: { provider: "opencode-go", model: "deepseek-v4.1-flash", variant: null, temperature: null, maxOutputTokens: null },
        },
    })),
    opexAvailability: vi.fn(async () => ({ available: true, reason: null })),
}))
vi.mock("@/features/opex-agent/server/files", () => ({ claimOpexFiles: vi.fn(async () => []), fileMarkers: () => [], resolveFileMarkers: async (messages: unknown) => messages }))
vi.mock("@/features/opex-agent/server/titler", () => ({ refreshSessionTitle: vi.fn(async () => undefined) }))
vi.mock("@/features/opex-agent/server/confirmations", () => ({ refreshConfirmations: async (parts: unknown) => parts, requestConfirmation: vi.fn() }))
vi.mock("@/features/opex-agent/server/tool-runtime", () => ({
    buildToolRuntime: () => ({ tools: {}, confirmations: new Map(), durations: new Map(), executed: new Set() }),
    stringifyForDisplay: String,
}))
vi.mock("@/features/opex-agent/server/tools/registry", () => ({ enabledOpexTools: () => [], findOpexTool: () => undefined, toolPermittedFor: () => true }))
vi.mock("@/features/opex-agent/server/scope", () => ({
    actorIdOf: () => "admin-1",
    actorNameOf: () => "Admin",
    roleOf: () => "admin",
    loadActor: vi.fn(),
    sessionScopeOf: vi.fn(),
    reloadScopeActor: vi.fn(),
    withCampaignContext: async (scope: unknown) => scope,
    userOpexScope: (actor: unknown) => ({ kind: "user", actor }),
}))
vi.mock("@/features/opex-agent/server/rate-limit", () => ({ assertAnonymousTurnAllowed: vi.fn() }))
vi.mock("@/features/opex-agent/app-docs", () => ({ appDocsInstructions: () => "" }))
vi.mock("@/features/ai/server/memory-block", () => ({ memoryBlock: vi.fn(async () => "") }))

import { sendMessage } from "@/features/opex-agent/server/runner"
import { opexAvailability } from "@/features/opex-agent/server/settings"

const scope = { kind: "user" as const, actor: { id: "admin-1", name: "Admin", role: "admin" as const } }


/** Custo do passo como o `takeStepCost` do modelo preparado pela biblioteca (DND-79): custo e cobrança do OpenCode Go. */
const stepCost = (meta: unknown) => {
    const go = (meta as { "opencode-go"?: { costUsd?: unknown; allowance?: number } } | undefined)?.["opencode-go"]
    return typeof go?.costUsd === "number" ? { costUsd: go.costUsd, billing: { source: "go", allowanceUsd: go.allowance ?? null, listCostUsd: null } } : null
}

describe("Agente Opex — custo do OpenCode Go no consumo", () => {
    // O turno de campanha importa estes módulos sob demanda: carregados aqui, a primeira carga não conta na espera de um caso.
    beforeAll(async () => {
        await Promise.all([import("@/features/campaigns/server/journal/agent-refs"), import("@/features/campaigns/server/improvisation/agent-tools")])
    }, 60_000)
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.counted.clear()
        mocks.prepareModel.mockResolvedValue({ model: {}, apiKeyId: "key_go", takeStepCost: stepCost, dispose: async () => undefined })
        mocks.findOneAndUpdate.mockResolvedValue({ nextSeq: 1, status: "idle", lastError: null })
        mocks.messageCreate.mockImplementation(async (doc: Record<string, unknown>) => ({ ...doc, toObject: () => doc }))
        mocks.streamText.mockReturnValue({
            fullStream: (async function* () {
                yield { type: "text-delta", text: "Olá" }
                yield { type: "finish-step", providerMetadata: { "opencode-go": { cost: 0, allowance: 0.002, costUsd: 0.002 } } }
                yield { type: "finish-step", providerMetadata: { "opencode-go": { cost: 0.001, allowance: 0.002, costUsd: 0.003 } } }
                yield { type: "finish", finishReason: "stop", totalUsage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } }
            })(),
            responseMessages: Promise.resolve([]),
        })
    })

    it("soma o custo dos passos no registro de consumo e usa a chave de conversa da sessão", async () => {
        const sessionId = new Types.ObjectId().toString()

        await sendMessage(sessionId, { text: "oi" }, "admin-1", scope)
        await vi.waitFor(() => expect(mocks.recordAiConsumption).toHaveBeenCalledTimes(1))

        expect(mocks.prepareModel).toHaveBeenCalledWith(expect.objectContaining({ provider: "opencode-go", model: "deepseek-v4.1-flash", sessionKey: `opex:${sessionId}` }))
        // DND-80: o usuário final é o usuário logado, no turno e no subagente de título.
        expect(mocks.prepareModel).toHaveBeenCalledWith(expect.objectContaining({ endUser: "admin-1", consumption: { origin: "opex-agent", subject: sessionId } }))
        const { refreshSessionTitle } = await import("@/features/opex-agent/server/titler")
        await vi.waitFor(() => expect(refreshSessionTitle).toHaveBeenCalledWith(sessionId, expect.anything(), expect.anything(), "admin-1"))
        const record = (mocks.recordAiConsumption.mock.calls[0] as unknown as [{ costUsd: number }])[0]
        expect(record).toMatchObject({ provider: "opencode-go", origin: "opex-agent", subject: sessionId, totalTokens: 15 })
        expect(record.costUsd).toBeCloseTo(0.005, 10)
        // A chave do chaveiro que respondeu e a cobrança somada dos passos (filtro por chave e cota do Go na aba Consumo).
        expect(record).toMatchObject({ apiKeyId: "key_go", billing: { source: "go", allowanceUsd: 0.004 } })
    })

    it("com uma campanha no escopo, o consumo tem origem própria", async () => {
        await sendMessage(new Types.ObjectId().toString(), { text: "oi" }, "admin-1", { ...scope, campaign: { id: "c1" } } as unknown as typeof scope)
        await vi.waitFor(() => expect(mocks.recordAiConsumption).toHaveBeenCalledTimes(1))
        expect(mocks.recordAiConsumption).toHaveBeenCalledWith(expect.objectContaining({ origin: "opex-agent-campaign" }))
    })

    it("sem custo informado pelo provedor, o consumo fica sem custo (null, nunca 0)", async () => {
        mocks.streamText.mockReturnValue({
            fullStream: (async function* () {
                yield { type: "finish-step", providerMetadata: undefined }
                yield { type: "finish", finishReason: "stop", totalUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } }
            })(),
            responseMessages: Promise.resolve([]),
        })

        await sendMessage(new Types.ObjectId().toString(), { text: "oi" }, "admin-1", scope)
        await vi.waitFor(() => expect(mocks.recordAiConsumption).toHaveBeenCalledTimes(1))

        expect(mocks.recordAiConsumption).toHaveBeenCalledWith(expect.objectContaining({ costUsd: null }))
    })

    describe("pedido de tempo do mestre (DND-176)", () => {
        const time = { requestId: "00000000-0000-4000-8000-000000000001", action: "end" as const, minutes: 30, told: "", place: null }
        const master = { ...scope, campaign: { id: "c1", owner: true } } as unknown as typeof scope
        const ask = (as = master) => sendMessage(new Types.ObjectId().toString(), { text: "Encerre.", time, focus: [] }, "admin-1", as)
        const failing = () =>
            mocks.streamText.mockReturnValue({
                fullStream: (async function* () {
                    yield { type: "error", error: new Error("caiu") }
                })(),
                responseMessages: Promise.resolve([]),
            })
        const ended = () => vi.waitFor(() => expect(mocks.recordAiConsumption).toHaveBeenCalledTimes(1))

        it("o custo tem origem própria, a mensagem guarda o pedido, e a resposta sem rascunho conta uma vez", async () => {
            await ask()
            await ended()
            expect(mocks.recordAiConsumption).toHaveBeenCalledWith(expect.objectContaining({ origin: "opex-agent-campaign-time" }))
            expect(mocks.messageCreate).toHaveBeenCalledWith(expect.objectContaining({ request: { focus: [], time } }))
            expect(mocks.count.mock.calls).toEqual([["pacing.improvise", "refused", expect.any(Number)]])
        })

        it("falha do modelo conta como erro", async () => {
            failing()
            await ask()
            await vi.waitFor(() => expect(mocks.count.mock.calls).toEqual([["pacing.improvise", "error", expect.any(Number)]]))
        })

        it("insistir no mesmo pedido não soma a mesma falha de novo; outro resultado e outro pedido contam", async () => {
            const { refreshSessionTitle } = await import("@/features/opex-agent/server/titler")
            const turns = (amount: number) => vi.waitFor(() => expect(refreshSessionTitle).toHaveBeenCalledTimes(amount))
            for (const amount of [1, 2]) {
                failing()
                await ask()
                await turns(amount)
            }
            expect(mocks.count.mock.calls.map(([, outcome]) => outcome)).toEqual(["error"])
            vi.mocked(opexAvailability).mockResolvedValue({ available: false, reason: "Desligado." } as never)
            for (const id of [time.requestId, time.requestId, "00000000-0000-4000-8000-000000000002"])
                await expect(sendMessage(new Types.ObjectId().toString(), { text: "Encerre.", time: { ...time, requestId: id }, focus: [] }, "admin-1", master)).rejects.toThrow("Desligado.")
            vi.mocked(opexAvailability).mockResolvedValue({ available: true, reason: null } as never)
            expect(mocks.count.mock.calls.map(([, outcome]) => outcome)).toEqual(["error", "refused", "refused"])
        })

        it("com o agente indisponível, a recusa conta uma vez e chega a quem pediu", async () => {
            vi.mocked(opexAvailability).mockResolvedValueOnce({ available: false, reason: "Desligado." } as never)
            await expect(ask()).rejects.toThrow("Desligado.")
            expect(mocks.count.mock.calls).toEqual([["pacing.improvise", "refused", undefined]])
        })

        it("de quem não é o mestre, o pedido é só uma mensagem comum", async () => {
            await ask({ ...scope, campaign: { id: "c1", owner: false } } as unknown as typeof scope)
            await ended()
            expect(mocks.recordAiConsumption).toHaveBeenCalledWith(expect.objectContaining({ origin: "opex-agent-campaign" }))
            expect(mocks.count).not.toHaveBeenCalled()
        })
    })
})
