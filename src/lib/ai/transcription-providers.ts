import { getAiProvider, type AiModelDto, type AiProviderId } from "./providers"

/**
 * Capacidades de transcrição dos provedores (módulo PURO, tela e servidor). O catálogo da biblioteca não diz quem ouve
 * áudio nem quem tem modelo de transcrição, então a lista fica no app (porto de `providers.ts` do Zaturno).
 */

/** Provedores com modelo de transcrição DEDICADA (speech-to-text da AI SDK). */
export const AI_DEDICATED_TRANSCRIPTION_PROVIDER_IDS = ["gemini", "openai"] as const
export type AiDedicatedTranscriptionProviderId = (typeof AI_DEDICATED_TRANSCRIPTION_PROVIDER_IDS)[number]

/** Provedores cujos modelos comuns ouvem áudio (modo `arquivo`). */
export const AI_AUDIO_FILE_PROVIDER_IDS = ["gemini", "vercel-gateway"] as const

/** Provedores que transcrevem em algum modo (aba "Transcrição de sessões"). */
export const AI_TRANSCRIPTION_PROVIDER_IDS = ["gemini", "openai", "vercel-gateway"] as const
export type AiTranscriptionProviderId = (typeof AI_TRANSCRIPTION_PROVIDER_IDS)[number]

/**
 * Como o áudio vira texto: `dedicado` = modelo de transcrição da AI SDK; `arquivo` = modelo comum que ouve o áudio,
 * recebendo o arquivo numa geração de texto.
 */
export const AI_TRANSCRIPTION_MODES = ["dedicado", "arquivo"] as const
export type AiTranscriptionMode = (typeof AI_TRANSCRIPTION_MODES)[number]

const transcriptionModel = (id: string, name: string): AiModelDto => ({ id, name, variants: [], group: null, contextWindow: null, free: false })

/** Modelos de transcrição conhecidos (a REST dos provedores não marca quais transcrevem). */
export const AI_TRANSCRIPTION_MODELS: Record<AiDedicatedTranscriptionProviderId, readonly AiModelDto[]> = {
    openai: [
        transcriptionModel("gpt-transcribe", "GPT Transcribe"),
        transcriptionModel("gpt-4o-mini-transcribe", "GPT-4o mini Transcribe"),
        transcriptionModel("gpt-4o-transcribe", "GPT-4o Transcribe"),
        transcriptionModel("whisper-1", "Whisper"),
    ],
    gemini: [transcriptionModel("gemini-transcribe-1", "Gemini Transcribe 1"), transcriptionModel("gemini-3.5-transcribe", "Gemini 3.5 Transcribe (geração anterior)")],
}

export function isAiTranscriptionProviderId(value: string): value is AiTranscriptionProviderId {
    return (AI_TRANSCRIPTION_PROVIDER_IDS as readonly string[]).includes(value)
}

export function isAiDedicatedTranscriptionProviderId(value: string): value is AiDedicatedTranscriptionProviderId {
    return (AI_DEDICATED_TRANSCRIPTION_PROVIDER_IDS as readonly string[]).includes(value)
}

/** Modos que o provedor oferece (vazio = não transcreve). */
export function transcriptionModesOf(provider: AiProviderId): AiTranscriptionMode[] {
    const modes: AiTranscriptionMode[] = []
    if (isAiDedicatedTranscriptionProviderId(provider)) modes.push("dedicado")
    if ((AI_AUDIO_FILE_PROVIDER_IDS as readonly string[]).includes(provider)) modes.push("arquivo")
    return modes
}

export function supportsTranscriptionMode(provider: AiProviderId, mode: AiTranscriptionMode): boolean {
    return transcriptionModesOf(provider).includes(mode)
}

/** O modelo está no catálogo fixo de transcrição dedicada do provedor? */
export function isDedicatedTranscriptionModel(provider: AiProviderId, model: string): boolean {
    return isAiDedicatedTranscriptionProviderId(provider) && AI_TRANSCRIPTION_MODELS[provider].some((item) => item.id === model)
}

/** Modelo do seletor da transcrição, com o modo que ele usa. */
export type TranscriptionModelOption = AiModelDto & { modo: AiTranscriptionMode }

/** Modelos da lista do provedor que não recebem áudio (imagem, vídeo, voz sintetizada, embeddings). */
const NOT_AUDIO_INPUT = /embedding|imagen|veo|tts|image|aqa/i

/**
 * Opções do seletor (porto de `transcription-models.ts` do Zaturno): primeiro os modelos dedicados (catálogo fixo),
 * depois os modelos comuns que ouvem áudio. Um id repetido fica só no grupo dedicado.
 */
export function transcriptionModelOptions(provider: AiProviderId, providerModels: readonly AiModelDto[]): TranscriptionModelOption[] {
    const modes = transcriptionModesOf(provider)
    const dedicated: TranscriptionModelOption[] =
        modes.includes("dedicado") && isAiDedicatedTranscriptionProviderId(provider) ? AI_TRANSCRIPTION_MODELS[provider].map((model) => ({ ...model, modo: "dedicado" as const })) : []
    if (!modes.includes("arquivo")) return dedicated
    const taken = new Set(dedicated.map((model) => model.id))
    const listening = providerModels.filter((model) => !taken.has(model.id) && !NOT_AUDIO_INPUT.test(model.id)).map((model): TranscriptionModelOption => ({ ...model, modo: "arquivo" }))
    return [...dedicated, ...listening]
}

/** Nome do provedor para mensagens (sem depender do catálogo da rede). */
export const transcriptionProviderName = (provider: AiProviderId) => getAiProvider(provider).name
