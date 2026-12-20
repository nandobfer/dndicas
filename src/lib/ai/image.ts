import type { generateImage } from "ai"
import { randomUUID } from "node:crypto"
import { debugFetch, integrationDebug } from "@/lib/integrations/debug"
import { recordAiConsumption } from "./consumption"
import { AiProviderError } from "./errors"
import { imageModelSupportsReferences, type AiImageProviderId, type AiModelDto } from "./providers"

/**
 * Geração de IMAGEM pela Vercel AI SDK (`generateImage`) — SOMENTE servidor. Extensão do DnDicas
 * sobre a camada de IA copiada do Opex (que só gera texto): usada pelo agente "Gerador de imagens".
 *
 * Provedores com modelos de imagem: Gemini (`*-image*` e Imagen) e OpenAI (`gpt-image-*`, `dall-e-*`).
 * A SDK `ai` e os clientes dos provedores entram sob demanda (`await import`), como em `stream.ts`.
 */

export { AI_IMAGE_PROVIDER_IDS, imageModelSupportsReferences, isAiImageProviderId, type AiImageProviderId } from "./providers"

/** Modelos de imagem do Gemini: os `gemini-*-image*` (nano banana) e o Imagen. */
export function isGeminiImageModel(id: string): boolean {
    return /^(gemini-.*image|imagen-)/i.test(id) && !/(tts|audio|live|embedding)/i.test(id)
}

/** Modelos de imagem da OpenAI. */
export function isOpenaiImageModel(id: string): boolean {
    return /^(gpt-image|dall-e)/i.test(id)
}

const toModel = (id: string, name?: string): AiModelDto => ({
    id,
    name: name ?? id,
    variants: [],
    group: null,
    contextWindow: null,
    free: false,
})

/** Chave em uso do chaveiro com troca em falha (401/402/403/429), como as listagens de modelos da biblioteca (DND-79). */
async function keyFailover() {
    return (await import("@nandobfer/integracoes/modules/integrations/ia/ai/api-keys")).fetchWithKeyFailover
}

async function listGeminiImageModels(signal?: AbortSignal): Promise<AiModelDto[]> {
    const [{ GEMINI_API_URL }, fetchWithKeyFailover] = await Promise.all([import("./gemini"), keyFailover()])
    const models: { name: string; displayName?: string }[] = []
    let pageToken: string | undefined
    // A chave que respondeu na primeira página segue nas próximas.
    let keys: NonNullable<Parameters<typeof fetchWithKeyFailover>[3]>["keys"] = undefined
    do {
        const url = `${GEMINI_API_URL}/models?pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`
        let res: Response
        try {
            const result = await fetchWithKeyFailover(
                "ai_gemini",
                "Gemini",
                (attempt) =>
                    debugFetch(integrationDebug("ai_gemini"), "Gemini", url, {
                        headers: { "x-goog-api-key": attempt.apiKey },
                        cache: "no-store",
                        signal,
                    }),
                { keys },
            )
            res = result.response
            keys = [result.key]
        } catch (error) {
            if (error instanceof AiProviderError) throw error
            throw new AiProviderError(`Não foi possível conectar ao Gemini: ${error instanceof Error ? error.message : String(error)}`)
        }
        if (res.status === 400 || res.status === 401 || res.status === 403)
            throw new AiProviderError(`O Gemini recusou a API key (HTTP ${res.status})`)
        if (!res.ok) throw new AiProviderError(`O Gemini respondeu HTTP ${res.status}`)
        const body = (await res.json()) as { models?: { name: string; displayName?: string }[]; nextPageToken?: string }
        models.push(...(body.models ?? []))
        pageToken = body.nextPageToken
    } while (pageToken)
    return models
        .map((model) => ({ id: model.name.replace(/^models\//, ""), name: model.displayName }))
        .filter((model) => isGeminiImageModel(model.id))
        .map((model) => toModel(model.id, model.name))
        .sort((a, b) => b.id.localeCompare(a.id))
}

async function listOpenaiImageModels(signal?: AbortSignal): Promise<AiModelDto[]> {
    const [{ OPENAI_API_URL }, fetchWithKeyFailover] = await Promise.all([import("./openai"), keyFailover()])
    let res: Response
    try {
        res = (
            await fetchWithKeyFailover("ai_openai", "OpenAI", (attempt) =>
                debugFetch(integrationDebug("ai_openai"), "OpenAI", `${OPENAI_API_URL}/models`, {
                    headers: { Authorization: `Bearer ${attempt.apiKey}` },
                    cache: "no-store",
                    signal,
                }),
            )
        ).response
    } catch (error) {
        if (error instanceof AiProviderError) throw error
        throw new AiProviderError(`Não foi possível conectar à OpenAI: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (res.status === 401 || res.status === 403) throw new AiProviderError(`A OpenAI recusou a API key (HTTP ${res.status})`)
    if (!res.ok) throw new AiProviderError(`A OpenAI respondeu HTTP ${res.status}`)
    const body = (await res.json()) as { data?: { id: string; created?: number }[] }
    return (body.data ?? [])
        .filter((model) => isOpenaiImageModel(model.id))
        .sort((a, b) => (b.created ?? 0) - (a.created ?? 0) || a.id.localeCompare(b.id))
        .map((model) => toModel(model.id))
}

export const IMAGE_MODEL_LISTERS: Record<AiImageProviderId, (signal?: AbortSignal) => Promise<AiModelDto[]>> = {
    gemini: listGeminiImageModels,
    openai: listOpenaiImageModels,
}

/** Imagem de referência enviada ao modelo junto do texto. */
export interface AiReferenceImage {
    data: Uint8Array
    mediaType: string
}

export interface AiImageRequest {
    provider: AiImageProviderId
    model: string
    prompt: string
    /** Imagens de referência: só vão ao modelo quando ele aceita (`imageModelSupportsReferences`). */
    referenceImages?: readonly AiReferenceImage[]
    /** `largura:altura` (ex.: `1:1`, `16:9`). */
    aspectRatio?: `${number}:${number}`
    signal?: AbortSignal
    /** Origem e referência no painel de consumo. */
    consumption?: { origin: string; subject?: string | null; dedupKey?: string }
    endUser?: string | null
    dispatch?: () => Promise<void>
}

export interface AiImageResult {
    responseId?: string
    buffer: Buffer
    mimeType: string
    durationMs: number
    /** Quantas imagens de referência foram enviadas ao modelo (0 quando ele não aceita ou não havia). */
    referencesUsed: number
}

/** Modelo de imagem e a chave do chaveiro que responde (o consumo é atribuído a ela). */
async function imageModelFor(request: AiImageRequest) {
    const created =
        request.provider === "gemini"
            ? await (await import("./gemini")).createGeminiProvider()
            : await (await import("./openai")).createOpenaiProvider()
    return { model: created.provider.image(request.model), currentKeyId: created.currentKeyId }
}

/** Gera UMA imagem. Lança `AiProviderError` com mensagem pt-BR quando o provedor falha. */
export async function generateAiImage(request: AiImageRequest): Promise<AiImageResult> {
    const startedAt = Date.now()
    const references =
        request.referenceImages?.length && imageModelSupportsReferences(request.provider, request.model) ? request.referenceImages : []
    let result: Awaited<ReturnType<typeof generateImage>>
    let currentKeyId: (() => string) | null = null
    try {
        const { generateImage } = await import("ai")
        const prepared = await imageModelFor(request)
        currentKeyId = prepared.currentKeyId
        request.signal?.throwIfAborted()
        await request.dispatch?.()
        result = await generateImage({
            ...(request.dispatch ? { maxRetries: 0 } : {}),
            ...(request.provider === "openai" && request.endUser
                ? {
                      providerOptions: {
                          openai: { user: (await import("node:crypto")).createHash("sha256").update(request.endUser).digest("hex") },
                      },
                  }
                : {}),
            model: prepared.model,
            prompt: references.length ? { text: request.prompt, images: references.map((image) => image.data) } : request.prompt,
            n: 1,
            ...(request.dispatch && request.provider === "openai" && request.model.startsWith("gpt-image")
                ? {
                      size:
                          request.aspectRatio === "1:1"
                              ? ("1024x1024" as const)
                              : request.aspectRatio?.startsWith("16") || request.aspectRatio === "4:3"
                                ? ("1536x1024" as const)
                                : ("1024x1536" as const),
                  }
                : {}),
            // A OpenAI aceita tamanhos; os demais, proporção.
            ...(request.aspectRatio && request.provider !== "openai" ? { aspectRatio: request.aspectRatio } : {}),
            abortSignal: request.signal,
        })
    } catch (error) {
        if (error instanceof AiProviderError) throw error
        throw new AiProviderError(
            `O ${request.provider === "gemini" ? "Gemini" : "OpenAI"} não gerou a imagem: ${error instanceof Error ? error.message : String(error)}`,
        )
    }
    const image = result.image
    if (!image?.uint8Array?.length) throw new AiProviderError("O provedor não devolveu nenhuma imagem")
    if (request.consumption) {
        const usage = result.usage as { inputTokens?: number; outputTokens?: number; totalTokens?: number } | undefined
        await recordAiConsumption({
            dedupKey: request.consumption.dedupKey ?? `image:${randomUUID()}`,
            provider: request.provider,
            origin: request.consumption.origin,
            subject: request.consumption.subject ?? null,
            model: request.model,
            inputTokens: usage?.inputTokens ?? null,
            outputTokens: usage?.outputTokens ?? null,
            totalTokens: usage?.totalTokens ?? null,
            costUsd: null,
            apiKeyId: currentKeyId?.() ?? null,
        })
    }
    const responseId = result.responses?.[0]?.headers?.["x-request-id"]
    return {
        ...(responseId ? { responseId } : {}),
        buffer: Buffer.from(image.uint8Array),
        mimeType: image.mediaType || "image/png",
        durationMs: Date.now() - startedAt,
        referencesUsed: references.length,
    }
}
