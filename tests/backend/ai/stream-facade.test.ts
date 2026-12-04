import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
    streamText: vi.fn(),
    libPrepareModel: vi.fn(),
    createOpencodeProvider: vi.fn(),
    recordAiConsumption: vi.fn(),
    opencodeModel: vi.fn(),
    dispose: vi.fn(),
}))

vi.mock("ai", () => ({ streamText: mocks.streamText }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/ai/stream", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    prepareModel: mocks.libPrepareModel,
}))
vi.mock("@/lib/ai/opencode", () => ({ createOpencodeProvider: mocks.createOpencodeProvider }))
vi.mock("@/lib/ai/consumption", () => ({ recordAiConsumption: mocks.recordAiConsumption }))

import { generateAiText, prepareModel, streamAi, type AiStreamEvent } from "@/lib/ai/stream"

/**
 * Fachada fina da geração (DND-79, D2): provedores, chaveiro e custos vêm do `prepareModel` da biblioteca; o app
 * acrescenta a conversa em `messages` e a sessão do OpenCode fixada (Agente Maddox), com o consumo gravado na origem.
 */

async function* parts(list: unknown[]) {
    for (const part of list) yield part
}

const finish = (cost?: number) => [
    { type: "text-delta", text: "Olá" },
    { type: "finish-step", providerMetadata: cost === undefined ? undefined : { opencode: { cost } } },
    { type: "finish", finishReason: "stop", totalUsage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } },
]

async function collect(generator: AsyncGenerator<AiStreamEvent>) {
    const events: AiStreamEvent[] = []
    for await (const event of generator) events.push(event)
    return events
}

describe("lib/ai/stream sobre @nandobfer/integracoes", () => {
    beforeEach(() => {
        mocks.streamText.mockReset().mockImplementation(() => ({ fullStream: parts(finish(0.25)) }))
        mocks.dispose.mockReset().mockResolvedValue(undefined)
        mocks.libPrepareModel.mockReset().mockResolvedValue({ model: { id: "lib-model" }, apiKeyId: "key_1", takeStepCost: () => ({ costUsd: 0.5, billing: null }), dispose: mocks.dispose })
        mocks.opencodeModel.mockReset().mockReturnValue({ id: "opencode-model" })
        mocks.createOpencodeProvider.mockReset().mockResolvedValue({ provider: Object.assign(mocks.opencodeModel, { dispose: mocks.dispose }), directory: "/srv/maddox" })
        mocks.recordAiConsumption.mockReset().mockResolvedValue(undefined)
    })

    it("provedores sem sessão fixada vão pelo prepareModel da biblioteca, com a chave da conversa", async () => {
        await prepareModel({ provider: "opencode-go", model: "kimi", variant: "high", sessionKey: "opex:s1" })
        expect(mocks.libPrepareModel).toHaveBeenCalledWith(expect.objectContaining({ provider: "opencode-go", model: "kimi", variant: "high", session: "opex:s1" }))
        expect(mocks.createOpencodeProvider).not.toHaveBeenCalled()
    })

    it("OpenCode com sessão fixada usa o modo existing, sem criar sessão nova (Agente Maddox, #846)", async () => {
        const prepared = await prepareModel({ provider: "opencode", model: "anthropic/claude", agent: "maddox", variant: "max", opencodeSessionId: "ses_123" })
        expect(mocks.libPrepareModel).not.toHaveBeenCalled()
        expect(mocks.opencodeModel).toHaveBeenCalledWith("anthropic/claude", expect.objectContaining({ sessionId: "ses_123", sessionMode: "existing", createNewSession: false, agent: "maddox", variant: "max", location: { directory: "/srv/maddox" } }))
        expect(prepared.takeStepCost({ opencode: { cost: 0.1 } })).toMatchObject({ costUsd: 0.1 })
    })

    it("DND-80: repassa o usuário final e a origem do consumo ao prepareModel da biblioteca (sem endUser, vai null)", async () => {
        await prepareModel({ provider: "custom-kado", model: "kado", sessionKey: "maddox:c1:narrator", endUser: "6a00000000000000000000aa", consumption: { origin: "maddox-narration", subject: "c1" } })
        expect(mocks.libPrepareModel).toHaveBeenLastCalledWith(expect.objectContaining({ provider: "custom-kado", endUser: "6a00000000000000000000aa", consumption: { origin: "maddox-narration", subject: "c1" } }))
        await collect(streamAi({ provider: "custom-kado", model: "kado", instructions: "", prompt: "oi", endUser: "6a00000000000000000000bb" }))
        expect(mocks.libPrepareModel).toHaveBeenLastCalledWith(expect.objectContaining({ endUser: "6a00000000000000000000bb" }))
        await prepareModel({ provider: "openai", model: "gpt" })
        expect(mocks.libPrepareModel).toHaveBeenLastCalledWith(expect.objectContaining({ endUser: null }))
    })

    it("DND-80: OpenCode com sessão fixada não passa pela biblioteca (o usuário final não se aplica)", async () => {
        await prepareModel({ provider: "opencode", model: "anthropic/claude", opencodeSessionId: "ses_1", endUser: "6a00000000000000000000aa" })
        expect(mocks.libPrepareModel).not.toHaveBeenCalled()
    })

    it("o JEV não gera texto", async () => {
        const events = await collect(streamAi({ provider: "jev", model: "jev", instructions: "", prompt: "x" }))
        expect(events).toEqual([{ type: "error", message: "O JEV decide de forma estruturada e não gera texto" }])
    })

    it("envia a conversa em messages (em vez do prompt) e grava o consumo com a chave que respondeu", async () => {
        const messages = [
            { role: "user" as const, content: "oi" },
            { role: "assistant" as const, content: "olá" },
            { role: "user" as const, content: "e agora?" },
        ]
        const events = await collect(streamAi({ provider: "anthropic", model: "claude", instructions: "seja breve", prompt: "ignorado", messages, consumption: { origin: "maddox-narration", subject: "c1" } }))
        const call = mocks.streamText.mock.calls[0]![0]
        expect(call.messages).toEqual(messages)
        expect(call).not.toHaveProperty("prompt")
        expect(events.at(-1)).toMatchObject({ type: "done", usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, costUsd: 0.5 } })
        expect(mocks.recordAiConsumption).toHaveBeenCalledWith(expect.objectContaining({ provider: "anthropic", origin: "maddox-narration", subject: "c1", model: "claude", apiKeyId: "key_1", costUsd: 0.5 }))
        expect(mocks.dispose).toHaveBeenCalled()
    })

    it("sem consumption não grava consumo; generateAiText junta os deltas", async () => {
        const result = await generateAiText({ provider: "gemini", model: "gemini-2.5", instructions: "", prompt: "oi" })
        expect(result.text).toBe("Olá")
        expect(mocks.streamText.mock.calls[0]![0].prompt).toBe("oi")
        expect(mocks.recordAiConsumption).not.toHaveBeenCalled()
    })

    it("falha do provedor vira um evento de erro em pt-BR e generateAiText lança", async () => {
        mocks.streamText.mockImplementation(() => ({ fullStream: parts([{ type: "error", error: Object.assign(new Error("Unauthorized"), { statusCode: 401 }) }]) }))
        const events = await collect(streamAi({ provider: "openai", model: "gpt", instructions: "", prompt: "oi" }))
        expect(events.at(-1)?.type).toBe("error")
        await expect(generateAiText({ provider: "openai", model: "gpt", instructions: "", prompt: "oi" })).rejects.toThrow()
    })
})
