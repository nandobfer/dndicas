import { beforeEach, describe, expect, it, vi } from "vitest"

const mock = vi.hoisted(() => ({
    transcribe: vi.fn(),
    consumption: vi.fn(),
    generate: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    transcription: vi.fn((model: string) => ({ model })),
}))
vi.mock("ai", () => ({ experimental_transcribe: mock.transcribe }))
vi.mock("@/lib/ai/consumption", () => ({ recordAiConsumption: mock.consumption }))
vi.mock("@/lib/ai/stream", () => ({ generateAiText: mock.generate }))
vi.mock("@/lib/ai/openai", () => ({ createOpenaiProvider: async () => ({ provider: { transcription: mock.transcription }, currentKeyId: () => "key-openai" }) }))
vi.mock("@/lib/ai/gemini", () => ({ createGeminiProvider: async () => ({ provider: { transcription: mock.transcription }, currentKeyId: () => "key-gemini" }) }))
vi.mock("@/lib/logger", () => ({ loggerFor: () => ({ warn: mock.warn, info: mock.info }) }))

import { cleanTranscript, fileInstructions, transcribeAudio, vocabularyPrompt, type TranscribeRequest } from "@/lib/ai/transcribe"

const request = (over: Partial<TranscribeRequest> = {}): TranscribeRequest => ({
    audio: new Uint8Array([1, 2, 3]),
    mediaType: "audio/mpeg",
    primary: { provider: "openai", model: "whisper-1", mode: "dedicado" },
    fallbacks: [{ provider: "gemini", model: "gemini-3-flash", mode: "arquivo" }],
    timeoutMs: 1000,
    endUser: "user-raw-id",
    consumption: { origin: "campaign-recording-transcription", key: "transcription:c:0:claim:0", subject: "s" },
    ...over,
})

beforeEach(() => vi.clearAllMocks())

describe("transcribeAudio", () => {
    it("dedicado devolve texto e segmentos em ms e registra o consumo com a chave estável", async () => {
        mock.transcribe.mockResolvedValue({ text: " Olá ", segments: [{ text: "Olá", startSecond: 0.5, endSecond: 1.25 }] })
        const result = await transcribeAudio(request())
        expect(result).toMatchObject({ ok: true, text: "Olá", segments: [{ text: "Olá", start: 500, end: 1250 }], choice: { provider: "openai" } })
        expect(mock.transcribe).toHaveBeenCalledWith(expect.objectContaining({ providerOptions: { openai: { language: "pt", timestampGranularities: ["segment"] } }, maxRetries: 0 }))
        expect(mock.consumption).toHaveBeenCalledWith(expect.objectContaining({ dedupKey: "transcription:c:0:claim:0:0", origin: "campaign-recording-transcription", apiKeyId: "key-openai", model: "whisper-1" }))
    })

    it("falha do provedor troca para a reserva multimodal, que recebe o arquivo e a instrução literal", async () => {
        mock.transcribe.mockRejectedValue(Object.assign(new Error("chave sk-secreta inválida em api.openai.com"), { name: "APICallError" }))
        mock.generate.mockResolvedValue({ text: "Transcrição: \"Rolem iniciativa.\"" })
        const result = await transcribeAudio(request())
        expect(result).toMatchObject({ ok: true, text: "Rolem iniciativa.", segments: null, choice: { provider: "gemini", mode: "arquivo" }, attempts: 2 })
        const call = mock.generate.mock.calls[0]![0]
        expect(call).toMatchObject({ provider: "gemini", files: [{ mediaType: "audio/mpeg" }], consumptionKey: "transcription:c:0:claim:0:1", endUser: "user-raw-id" })
        expect(call.instructions).toContain("[inaudível]")
        // O log nunca recebe a mensagem do provedor, o texto nem o usuário final.
        const logged = JSON.stringify([...mock.warn.mock.calls, ...mock.info.mock.calls])
        expect(logged).not.toContain("sk-secreta")
        expect(logged).not.toContain("Rolem")
        expect(logged).not.toContain("user-raw-id")
        expect(logged).toContain('"code":"provider"')
    })

    it("tempo-limite vira `timeout` e também aciona a reserva", async () => {
        mock.transcribe.mockImplementation(({ abortSignal }: { abortSignal: AbortSignal }) => new Promise((_, reject) => abortSignal.addEventListener("abort", () => reject(new Error("abort")))))
        mock.generate.mockRejectedValue(new Error("falhou"))
        const result = await transcribeAudio(request({ timeoutMs: 20 }))
        expect(result).toMatchObject({ ok: false, code: "provider", attempts: 2 })
        expect(mock.warn.mock.calls.some(([data]) => data.code === "timeout")).toBe(true)
    })

    it("resposta inválida e cancelamento não trocam de modelo", async () => {
        mock.transcribe.mockRejectedValue(Object.assign(new Error("x"), { name: "AI_NoTranscriptGeneratedError" }))
        expect(await transcribeAudio(request())).toMatchObject({ ok: false, code: "invalid", attempts: 1 })
        const controller = new AbortController()
        mock.transcribe.mockImplementation(async () => {
            controller.abort()
            throw new Error("abort")
        })
        expect(await transcribeAudio(request({ signal: controller.signal }))).toMatchObject({ ok: false, code: "aborted", attempts: 1 })
        expect(mock.generate).not.toHaveBeenCalled()
    })

    it("modo que o provedor não oferece é indisponível sem chamar a rede", async () => {
        mock.generate.mockResolvedValue({ text: "ok" })
        const result = await transcribeAudio(request({ primary: { provider: "openai", model: "gpt-4o", mode: "arquivo" }, fallbacks: [] }))
        expect(result).toMatchObject({ ok: false, code: "unavailable" })
        expect(mock.generate).not.toHaveBeenCalled()
    })

    it("vocabulário vai no `prompt` do Whisper e no `customVocabulary` do Gemini, sem repetidos", async () => {
        mock.transcribe.mockResolvedValue({ text: "ok", segments: [] })
        const vocabulary = ["Thorin", "thorin ", "Xal'atath", "iniciativa"]
        await transcribeAudio(request({ vocabulary }))
        expect(mock.transcribe.mock.calls[0]![0].providerOptions.openai).toEqual({
            language: "pt",
            timestampGranularities: ["segment"],
            prompt: "Nomes e termos da mesa de RPG: Thorin, Xal'atath, iniciativa.",
        })
        await transcribeAudio(request({ vocabulary, primary: { provider: "gemini", model: "gemini-transcribe-1", mode: "dedicado" } }))
        expect(mock.transcribe.mock.calls[1]![0].providerOptions.google).toEqual({ languageCodes: ["pt-BR"], customVocabulary: ["Thorin", "Xal'atath", "iniciativa"] })
    })

    it("sem vocabulário não envia `prompt`; o contexto respeita o limite e prioriza os primeiros termos", async () => {
        mock.transcribe.mockResolvedValue({ text: "ok", segments: [] })
        await transcribeAudio(request({ vocabulary: [] }))
        expect(mock.transcribe.mock.calls[0]![0].providerOptions.openai).not.toHaveProperty("prompt")
        const many = Array.from({ length: 200 }, (_, i) => `Nome${i}`)
        const prompt = vocabularyPrompt(many)!
        expect(prompt.length).toBeLessThanOrEqual(600)
        expect(prompt).toContain("Nome0,")
        expect(prompt).not.toContain("Nome199")
        expect(fileInstructions(["Thorin"])).toContain("Thorin")
        expect(fileInstructions([])).not.toContain("Nomes e termos")
    })

    it("limpa o que o modelo comum acrescenta", () => {
        expect(cleanTranscript('  Aqui está a transcrição: "oi"  ')).toBe("oi")
    })
})
