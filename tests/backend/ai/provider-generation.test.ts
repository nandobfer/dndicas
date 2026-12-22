import { beforeEach, describe, expect, it, vi } from "vitest"
import { Types } from "mongoose"

/**
 * DND-81: Agente Opex e "Entender com IA" com um provedor antes ausente (customizado, Command Code, Vercel AI Gateway).
 * A configuração é salva pelo serviço real, relida pela entrada real da geração (turno do Opex, chat do Entender com IA)
 * e o provedor, o modelo e a variante salvos chegam ao adaptador (`prepareModel`, provedor externo simulado).
 */

const mocks = vi.hoisted(() => ({
    store: new Map<string, { feature: string; settings: Record<string, unknown>; updatedAt: Date; updatedBy: string }>(),
    prepareModel: vi.fn(),
    streamText: vi.fn(),
    findOneAndUpdate: vi.fn(),
    messageCreate: vi.fn(),
}))

vi.mock("ai", () => ({ streamText: mocks.streamText, stepCountIs: (count: number) => ({ count }), isLoopFinished: () => () => false }))
vi.mock("@/lib/ai/stream", () => ({
    prepareModel: mocks.prepareModel,
    samplingOptions: () => ({}),
    describeAiError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}))
vi.mock("@/lib/ai/consumption", () => ({ recordAiConsumption: vi.fn(async () => undefined) }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(async () => undefined), recordAudit: vi.fn(async () => undefined), AcaoAuditoria: { CRIAR: "CRIAR", ATUALIZAR: "ATUALIZAR", EXCLUIR: "EXCLUIR" } }))
vi.mock("@/lib/db/models/Ai", () => ({
    AiFeatureSetting: {
        findOne: ({ feature }: { feature: string }) => ({ lean: async () => mocks.store.get(feature) ?? null }),
        updateOne: async ({ feature }: { feature: string }, update: { $set: { settings: Record<string, unknown>; updatedAt: Date; updatedBy: string } }) => {
            mocks.store.set(feature, { feature, ...update.$set })
        },
    },
}))
vi.mock("@/lib/ai/catalog", () => ({
    getAiProviderStatuses: vi.fn(async () => ["gemini", "command-code", "vercel-gateway", "custom-kado"].map((id) => ({ id, configured: true, connected: true }))),
    listAiModels: vi.fn(async (provider: string) => [{ id: `${provider}-model`, name: "Modelo", variants: ["high"] }]),
    listAiAgents: vi.fn(async () => []),
    listAiImageModels: vi.fn(async () => []),
}))
vi.mock("@/lib/pusher/channels", () => ({ publishAppEvent: vi.fn(async () => undefined) }))
vi.mock("@/features/ai/server/memory-block", () => ({ memoryBlock: vi.fn(async () => "") }))
vi.mock("@/features/entity-understanding/services/entity-understanding-tools", () => ({ createEntityUnderstandingTools: () => ({}) }))

// Agente Opex: só o necessário para o turno rodar sem banco.
vi.mock("@/lib/db/models/Opex", () => ({
    OpexSession: { findOneAndUpdate: (...args: unknown[]) => ({ lean: async () => mocks.findOneAndUpdate(...args) }), updateOne: vi.fn(async () => undefined) },
    OpexMessage: { create: mocks.messageCreate, find: () => ({ sort: () => ({ select: () => ({ lean: async () => [] }) }) }) },
}))
vi.mock("@/features/opex-agent/server/sessions", () => ({
    opexDb: vi.fn(async () => undefined),
    loadSession: vi.fn(async () => ({ summary: "" })),
    loadSessionRaw: vi.fn(),
    publishSessionUpdated: vi.fn(async () => undefined),
    toMessageDto: (doc: { _id: Types.ObjectId }) => ({ id: String(doc._id) }),
    anonymousExpiry: vi.fn(),
}))
vi.mock("@/features/opex-agent/server/files", () => ({ claimOpexFiles: vi.fn(async () => []), fileMarkers: () => [], resolveFileMarkers: async (messages: unknown) => messages }))
vi.mock("@/features/opex-agent/server/titler", () => ({ refreshSessionTitle: vi.fn(async () => undefined) }))
vi.mock("@/features/opex-agent/server/confirmations", () => ({ refreshConfirmations: async (parts: unknown) => parts, requestConfirmation: vi.fn() }))
vi.mock("@/features/opex-agent/server/tool-runtime", () => ({ buildToolRuntime: () => ({ tools: {}, confirmations: new Map(), durations: new Map(), executed: new Set() }), stringifyForDisplay: String }))
vi.mock("@/features/opex-agent/server/tools/registry", () => ({ opexToolMetas: () => [], enabledOpexTools: () => [], findOpexTool: () => undefined, toolPermittedFor: () => true }))
vi.mock("@/features/opex-agent/server/scope", () => ({
    actorIdOf: () => "admin-1",
    actorNameOf: () => "Admin",
    roleOf: () => "admin",
    loadActor: vi.fn(),
    sessionScopeOf: vi.fn(),
    userOpexScope: (actor: unknown) => ({ kind: "user", actor }),
    reloadScopeActor: vi.fn(),
    withCampaignContext: async (scope: unknown) => scope,
}))
vi.mock("@/features/opex-agent/server/rate-limit", () => ({ assertAnonymousTurnAllowed: vi.fn() }))
vi.mock("@/features/opex-agent/app-docs", () => ({ appDocsInstructions: () => "" }))

const { DEFAULT_OPEX_AGENT_SETTINGS } = await import("@/features/opex-agent/schemas")
const { DEFAULT_ENTITY_UNDERSTANDING_SETTINGS } = await import("@/features/ai/schemas")
const { saveOpexSettings } = await import("@/features/opex-agent/server/settings")
const { saveEntityUnderstandingSettings } = await import("@/features/ai/server/settings")
const { sendMessage } = await import("@/features/opex-agent/server/runner")
const { prepareEntityUnderstanding, streamEntityUnderstanding } = await import("@/features/ai/server/entity-understanding")

const PROVIDERS = ["custom-kado", "command-code", "vercel-gateway"] as const
const main = (provider: string) => ({ provider, model: `${provider}-model`, variant: "high", temperature: null, maxOutputTokens: null }) as never

beforeEach(() => {
    vi.clearAllMocks()
    mocks.store.clear()
    mocks.prepareModel.mockResolvedValue({ model: {}, apiKeyId: null, takeStepCost: () => null, dispose: async () => undefined })
    mocks.findOneAndUpdate.mockResolvedValue({ nextSeq: 1, status: "idle", lastError: null })
    mocks.messageCreate.mockImplementation(async (doc: Record<string, unknown>) => ({ ...doc, toObject: () => doc }))
    mocks.streamText.mockImplementation(() => ({
        fullStream: (async function* () {
            yield { type: "text-delta", text: "Olá" }
            yield { type: "finish", finishReason: "stop", totalUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } }
        })(),
        responseMessages: Promise.resolve([]),
    }))
})

describe("Agente Opex: o turno usa o provedor salvo", () => {
    it.each(PROVIDERS)("%s", async (provider) => {
        await saveOpexSettings({ ...DEFAULT_OPEX_AGENT_SETTINGS, enabled: true, main: main(provider) }, "admin-1")
        const sessionId = new Types.ObjectId().toString()
        await sendMessage(sessionId, { text: "oi" }, "admin-1", { kind: "user", actor: { id: "admin-1", name: "Admin", role: "admin" } } as never)
        await vi.waitFor(() => expect(mocks.prepareModel).toHaveBeenCalled())
        expect(mocks.prepareModel).toHaveBeenCalledWith(expect.objectContaining({ provider, model: `${provider}-model`, variant: "high", consumption: { origin: "opex-agent", subject: sessionId } }))
    })
})

describe("Entender com IA: o chat usa o provedor salvo", () => {
    it.each(PROVIDERS)("%s", async (provider) => {
        await saveEntityUnderstandingSettings({ ...DEFAULT_ENTITY_UNDERSTANDING_SETTINGS, enabled: true, main: main(provider) }, "admin-1")
        const prepared = await prepareEntityUnderstanding()
        const chunks: unknown[] = []
        for await (const chunk of streamEntityUnderstanding({ entityType: "spell", entityId: "s1", entity: { name: "Bola de Fogo" }, mode: "conversation", messages: [{ role: "user", html: "O que faz?" }] }, prepared, { userId: "u1" })) chunks.push(chunk)
        expect(chunks).toContainEqual({ type: "text", text: "Olá" })
        expect(mocks.prepareModel).toHaveBeenCalledWith(expect.objectContaining({ provider, model: `${provider}-model`, variant: "high", endUser: "u1" }))
    })
})
