import { loggerFor } from "@/lib/logger"
import type { AiProviderId } from "./providers"
import { supportsTranscriptionMode, type AiTranscriptionMode } from "./transcription-providers"

/**
 * Transcrição de áudio (speech-to-text) pela Vercel AI SDK — SOMENTE servidor. Porto de `transcribe.ts` do Zaturno
 * (DND-101): tempo-limite por tentativa, consumo registrado sem conteúdo, corrente de reservas (cada uma com o próprio
 * modo) e nenhuma mensagem do provedor exposta. Os clientes do Gemini e da OpenAI (chaveiro e troca de chave) vêm da
 * biblioteca `@nandobfer/integracoes`; a SDK e os clientes entram sob demanda (`await import`).
 */

export interface TranscriptionChoice {
    provider: AiProviderId
    model: string
    /** `dedicado` (modelo de transcrição) ou `arquivo` (modelo comum que ouve o arquivo). */
    mode: AiTranscriptionMode
}

export interface TranscribeRequest {
    audio: Uint8Array
    /** Tipo do arquivo enviado (o trecho extraído é MP3 mono). */
    mediaType: string
    primary: TranscriptionChoice
    fallbacks?: readonly TranscriptionChoice[]
    /** Prazo de cada tentativa: cada reserva tem o próprio. */
    timeoutMs: number
    /** Cancelamento externo (lease perdida): encerra a corrente sem trocar de modelo. */
    signal?: AbortSignal
    /** Id cru do usuário final (DND-80); a biblioteca faz o hash. */
    endUser?: string | null
    /** Origem do painel de consumo e a identidade estável da chamada; a posição na corrente completa o `dedupKey`. */
    consumption: { origin: string; key: string; subject?: string | null }
    /** Nomes e termos que o áudio pode conter (personagens, NPCs, termos de D&D): só ajuda o modelo a grafá-los. */
    vocabulary?: readonly string[]
}

/** Trecho com horário relativo ao início do áudio enviado (ms). */
export type TranscriptionSegment = { text: string; start: number; end: number }
/** Códigos fixos das falhas (nunca a mensagem do provedor). */
export type TranscriptionFailure = "timeout" | "provider" | "invalid" | "unavailable" | "aborted"
export type TranscribeResult =
    | { ok: true; text: string; segments: TranscriptionSegment[] | null; choice: TranscriptionChoice; attempts: number; durationMs: number }
    | { ok: false; code: TranscriptionFailure; choice: TranscriptionChoice; attempts: number; durationMs: number }

type Attempt = { ok: true; text: string; segments: TranscriptionSegment[] | null; durationMs: number } | { ok: false; code: TranscriptionFailure; durationMs: number }

/** Instruções fixas do modo `arquivo`: só a fala, literal, marcando o que não dá para entender. */
export const TRANSCRIPTION_FILE_INSTRUCTIONS = `Você é um transcritor de áudio. Transcreva literalmente o que é falado no áudio, em português do Brasil.
Não resuma, não traduza, não corrija e não comente.
Quando uma palavra ou frase não puder ser entendida, escreva [inaudível] no lugar, sem adivinhar.
Responda somente com o texto transcrito, sem título, aspas ou explicações.
Se não houver fala no áudio, responda vazio.`

/** Limpa o que o modelo comum pode acrescentar: espaços, prefixo "Transcrição:" e aspas em volta do texto inteiro. */
export function cleanTranscript(text: string): string {
    let out = text
        .trim()
        .replace(/^(?:aqui está a )?transcrição(?: do áudio)?\s*:\s*/i, "")
        .trim()
    const quoted = /^(["“”'])([\s\S]*)(["“”'])$/.exec(out)
    if (quoted) out = quoted[2]!.trim()
    return out
}

/** Limites do vocabulário: o Whisper só considera os últimos 224 tokens do `prompt`; o Gemini aceita até 1.000 termos. */
export const VOCABULARY_PROMPT_CHARS = 600
export const VOCABULARY_MAX_TERMS = 1000

/** Termos únicos (sem diferenciar maiúsculas), na ordem recebida. */
export function vocabularyTerms(vocabulary: readonly string[] = []): string[] {
    const seen = new Set<string>()
    const out: string[] = []
    for (const raw of vocabulary) {
        const term = raw.replace(/\s+/g, " ").trim()
        const key = term.toLocaleLowerCase("pt-BR")
        if (!term || seen.has(key)) continue
        seen.add(key)
        out.push(term)
        if (out.length >= VOCABULARY_MAX_TERMS) break
    }
    return out
}

/**
 * Contexto do `prompt` da OpenAI: "Nomes e termos: A, B, C." dentro do limite de caracteres. Os primeiros termos têm
 * prioridade (quem chama põe os nomes da campanha antes dos termos genéricos).
 */
export function vocabularyPrompt(vocabulary: readonly string[] = []): string | null {
    const prefix = "Nomes e termos da mesa de RPG: "
    const kept: string[] = []
    let size = prefix.length + 1
    for (const term of vocabularyTerms(vocabulary)) {
        const extra = term.length + (kept.length ? 2 : 0)
        if (size + extra > VOCABULARY_PROMPT_CHARS) break
        kept.push(term)
        size += extra
    }
    return kept.length ? `${prefix}${kept.join(", ")}.` : null
}

const log = loggerFor({ module: "ai", feature: "transcription" })
const FALLBACK_CODES: readonly TranscriptionFailure[] = ["provider", "timeout", "unavailable"]

/** Corrente sem repetidos (mesmo provedor, modelo e modo). */
export function transcriptionChain(primary: TranscriptionChoice, fallbacks: readonly TranscriptionChoice[] = []): TranscriptionChoice[] {
    const seen = new Set<string>()
    return [primary, ...fallbacks].filter((choice) => {
        const id = `${choice.provider}|${choice.model}|${choice.mode}`
        if (!choice.model || seen.has(id)) return false
        seen.add(id)
        return true
    })
}

/** Transcreve um áudio. Nunca lança: falhas viram `{ ok: false, code }`. */
export async function transcribeAudio(request: TranscribeRequest): Promise<TranscribeResult> {
    const chain = transcriptionChain(request.primary, request.fallbacks)
    if (!chain.length) return { ok: false, code: "unavailable", choice: request.primary, attempts: 0, durationMs: 0 }
    const { runModelChain } = await import("@nandobfer/integracoes/ia/agents")
    let durationMs = 0
    const run = await runModelChain<TranscriptionChoice, Attempt>(
        chain,
        async (choice, index) => {
            const attempt = await transcribeOnce(request, choice, index)
            durationMs += attempt.durationMs
            return attempt
        },
        {
            signal: request.signal,
            shouldFallback: (result) => !result.ok && FALLBACK_CODES.includes(result.code),
            reason: (result) => (result.ok ? null : result.code),
            onSwitch: ({ from, to, index }) =>
                log.warn({ from: `${from.provider}/${from.model}`, to: `${to.provider}/${to.model}`, index }, "[ai] Transcrição principal falhou: usando a reserva"),
        },
    )
    const attempts = run.results.length
    const result = run.result
    if (result.ok) return { ok: true, text: result.text, segments: result.segments, choice: run.choice, attempts, durationMs }
    return { ok: false, code: request.signal?.aborted ? "aborted" : result.code, choice: run.choice, attempts, durationMs }
}

function timeoutSignal(request: TranscribeRequest) {
    const timeout = AbortSignal.timeout(request.timeoutMs)
    return { timeout, signal: request.signal ? AbortSignal.any([request.signal, timeout]) : timeout }
}

function classify(error: unknown, request: TranscribeRequest, timeout: AbortSignal): TranscriptionFailure {
    if (request.signal?.aborted) return "aborted"
    if (timeout.aborted) return "timeout"
    const name = error instanceof Error ? error.name : ""
    if (/NoTranscriptGenerated|TypeValidation|JSONParse|InvalidResponseData/i.test(name)) return "invalid"
    return "provider"
}

async function transcribeOnce(request: TranscribeRequest, choice: TranscriptionChoice, index: number): Promise<Attempt> {
    const startedAt = Date.now()
    if (!supportsTranscriptionMode(choice.provider, choice.mode)) {
        log.warn({ provider: choice.provider, model: choice.model, code: "unavailable" }, "[ai] Modo de transcrição indisponível no provedor")
        return { ok: false, code: "unavailable", durationMs: 0 }
    }
    const { timeout, signal } = timeoutSignal(request)
    const dedupKey = `${request.consumption.key}:${index}`
    try {
        const attempt = choice.mode === "arquivo" ? await withFile(request, choice, signal, dedupKey) : await dedicated(request, choice, signal, dedupKey)
        const durationMs = Date.now() - startedAt
        log.info({ provider: choice.provider, model: choice.model, mode: choice.mode, durationMs }, "[ai] Trecho transcrito")
        return { ...attempt, durationMs }
    } catch (error) {
        const durationMs = Date.now() - startedAt
        const code = classify(error, request, timeout)
        log.warn({ provider: choice.provider, model: choice.model, mode: choice.mode, code, durationMs }, "[ai] Falha na transcrição")
        return { ok: false, code, durationMs }
    }
}

async function dedicated(request: TranscribeRequest, choice: TranscriptionChoice, signal: AbortSignal, dedupKey: string) {
    const [{ experimental_transcribe: transcribe }, { recordAiConsumption }] = await Promise.all([import("ai"), import("./consumption")])
    const client = choice.provider === "gemini" ? await (await import("./gemini")).createGeminiProvider() : await (await import("./openai")).createOpenaiProvider()
    const terms = vocabularyTerms(request.vocabulary)
    const prompt = vocabularyPrompt(terms)
    const providerOptions: Record<string, Record<string, string | string[]>> =
        choice.provider === "gemini"
            ? { google: { languageCodes: ["pt-BR"], ...(terms.length ? { customVocabulary: terms } : {}) } }
            : {
                  openai: {
                      language: "pt",
                      ...(choice.model === "whisper-1" ? { timestampGranularities: ["segment"] } : {}),
                      // O modelo com separação de falantes não aceita `prompt`.
                      ...(prompt && !choice.model.includes("diarize") ? { prompt } : {}),
                  },
              }
    const result = await transcribe({
        model: client.provider.transcription(choice.model),
        audio: request.audio,
        providerOptions,
        abortSignal: signal,
        maxRetries: 0,
    })
    await recordAiConsumption({
        dedupKey,
        provider: choice.provider,
        origin: request.consumption.origin,
        subject: request.consumption.subject ?? null,
        model: choice.model,
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
        costUsd: null,
        apiKeyId: client.currentKeyId(),
    })
    const segments = (result.segments ?? [])
        .filter((s) => Number.isFinite(s.startSecond) && Number.isFinite(s.endSecond) && s.text.trim())
        .map((s) => ({ text: s.text.trim(), start: Math.round(s.startSecond * 1000), end: Math.round(s.endSecond * 1000) }))
    return { ok: true as const, text: result.text.trim(), segments: segments.length ? segments : null }
}

/** Instruções do modo `arquivo`, com a grafia dos nomes da campanha quando houver. */
export function fileInstructions(vocabulary?: readonly string[]): string {
    const prompt = vocabularyPrompt(vocabulary)
    if (!prompt) return TRANSCRIPTION_FILE_INSTRUCTIONS
    return `${TRANSCRIPTION_FILE_INSTRUCTIONS}\nQuando ouvir um destes nomes ou termos, use esta grafia (não os escreva se não forem ditos). ${prompt}`
}

async function withFile(request: TranscribeRequest, choice: TranscriptionChoice, signal: AbortSignal, dedupKey: string) {
    const { generateAiText } = await import("./stream")
    const result = await generateAiText({
        provider: choice.provider,
        model: choice.model,
        temperature: 0,
        instructions: fileInstructions(request.vocabulary),
        prompt: "Transcreva este áudio.",
        files: [{ data: request.audio, mediaType: request.mediaType }],
        signal,
        endUser: request.endUser ?? null,
        consumption: { origin: request.consumption.origin, subject: request.consumption.subject ?? null },
        consumptionKey: dedupKey,
        dispatch: async () => {},
    })
    return { ok: true as const, text: cleanTranscript(result.text), segments: null }
}
