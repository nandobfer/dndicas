import { DomainError } from "@/lib/api/route"
import { generateAiImage, type AiReferenceImage } from "@/lib/ai/image"
import { AiProviderError } from "@/lib/ai/errors"
import { isAiImageProviderId, campaignImageRatios, type CampaignRatio } from "@/lib/ai/providers"
import { loggerFor } from "@/lib/logger"
import { buildFileProxyUrl, getImageExtensionFromMimeType, uploadFile } from "@/core/storage/s3"
import { IMAGE_ASPECT_RATIOS, IMAGE_GENERATOR_CONSUMPTION_ORIGIN, MAX_GENERATED_IMAGE_SIZE_BYTES, type ImageAspectRatio } from "../constants"
import { memoriesSection } from "../memories-prompt"
import type { ImageGeneratorSettings } from "../schemas"
import { availabilityOfImageGenerator, loadImageGeneratorSettings } from "./settings"
import { memoryBlock } from "./memory-block"

/**
 * Agente "Gerador de imagens" (Integrações › Provedores de IA › Gerador de imagens): gera a arte de
 * uma entidade a partir do JSON do formulário/ficha (ou de um prompt livre) e grava no Storage S3.
 * Substitui o antigo gerador fixo no Gemini (`src/core/ai`). Sem configuração não há fallback:
 * responde 409 com o motivo.
 */

export class GeneratedImageTooLargeError extends DomainError {
    constructor() {
        super(422, "A imagem gerada excedeu o limite de 5MB.", "AI_IMAGE_TOO_LARGE")
        this.name = "GeneratedImageTooLargeError"
    }
}

export interface StoredGeneratedImage {
    key: string
    url: string
    mimeType: string
    /** Imagens de referência que chegaram ao modelo (0 = só texto). */
    referencesUsed?: number
}

export interface GenerateDndImageInput {
    privateGeneration?: {
        dedupKey: string
        provider: string
        model: string
        dispatch: () => Promise<void>
        save: (image: import("@/lib/ai/image").AiImageResult) => Promise<string>
    }
    /** Prompt livre (usado quando não há `formData`). */
    prompt?: string
    entityLabel?: string
    preferredAspectRatio?: string
    formData?: unknown
    userId: string
    /** Imagens de referência (aparência de personagens, NPCs etc.); ignoradas se o modelo não aceitar. */
    referenceImages?: readonly AiReferenceImage[]
    /** Chave no storage (padrão `ai/generated/{usuário}/{ts}`); a extensão vem do tipo da imagem. */
    storageKey?: string
    /** Origem no painel de consumo (padrão: Gerador de imagens). */
    consumptionOrigin?: string
    /** Assunto no painel de consumo (padrão: o rótulo da entidade). */
    consumptionSubject?: string | null
    signal?: AbortSignal
}

const log = loggerFor({ module: "ai", feature: "image-generator" })

function aspectRatioOf(value: string | undefined, fallback: ImageAspectRatio): ImageAspectRatio {
    return value && (IMAGE_ASPECT_RATIOS as readonly string[]).includes(value) ? (value as ImageAspectRatio) : fallback
}

/** Prompt final: instruções configuradas + memórias do agente + contexto (JSON) da entidade. Módulo testável. */
export function buildImagePrompt(
    settings: Pick<ImageGeneratorSettings, "instructions">,
    memories: string,
    input: Pick<GenerateDndImageInput, "prompt" | "entityLabel" | "formData">,
    aspectRatio: CampaignRatio,
): string {
    const parts = [settings.instructions.trim() + memoriesSection(memories), `Proporção da arte: ${aspectRatio}.`]
    if (typeof input.formData === "undefined") {
        if (input.entityLabel) parts.push(`Contexto principal da entidade: ${input.entityLabel}.`)
        parts.push("Pedido:", input.prompt?.trim() ?? "")
        return parts.join("\n\n")
    }
    let serialized: string
    try {
        serialized = JSON.stringify(input.formData, null, 2)
    } catch {
        serialized = "{}"
    }
    parts.push(`Contexto principal da entidade: ${input.entityLabel || "Entidade de D&D"}.`, "JSON do formulário:", serialized)
    return parts.join("\n\n")
}

/** Gera a imagem com o agente configurado e grava em `ai/generated/{usuário}/…`. */
export async function generateAndStoreDndImage(input: GenerateDndImageInput): Promise<StoredGeneratedImage> {
    const { settings } = await loadImageGeneratorSettings()
    const availability = await availabilityOfImageGenerator(settings)
    if (!availability.available || !settings.provider || !settings.model || !isAiImageProviderId(settings.provider)) {
        throw new DomainError(
            409,
            availability.reason ?? "O Gerador de imagens não está configurado em Integrações › Provedores de IA.",
            "AI_IMAGE_UNAVAILABLE",
        )
    }
    const job = input.privateGeneration
    const aspectRatio = job ? campaignImageRatios(settings.provider, settings.model).find(r => r === input.preferredAspectRatio)
        : aspectRatioOf(input.preferredAspectRatio, settings.defaultAspectRatio)
    if (!aspectRatio) throw new DomainError(409, "Revise a proporção para o modelo atual.")
    if (job && (job.provider !== settings.provider || job.model !== settings.model))
        throw new DomainError(409, "O gerador mudou. Revise as referências.")
    const prompt = buildImagePrompt(settings, await memoryBlock("image-generator"), input, aspectRatio)

    let generated: Awaited<ReturnType<typeof generateAiImage>>
    try {
        generated = await generateAiImage({
            provider: settings.provider,
            model: settings.model,
            prompt,
            aspectRatio,
            referenceImages: input.referenceImages,
            signal: input.signal,
            ...(job ? { dispatch: job.dispatch, endUser: (await import("@/lib/ai/end-user")).aiEndUserOf(input.userId) } : {}),
            consumption: {
                ...(job ? { dedupKey: job.dedupKey } : {}),
                origin: input.consumptionOrigin ?? IMAGE_GENERATOR_CONSUMPTION_ORIGIN,
                subject: input.consumptionSubject !== undefined ? input.consumptionSubject : (input.entityLabel ?? null),
            },
        })
    } catch (error) {
        if (job) throw error
        if (error instanceof AiProviderError) {
            log.warn({ err: error.message, provider: settings.provider, model: settings.model }, "[ai] falha ao gerar imagem")
            throw new DomainError(502, error.message, "AI_IMAGE_GENERATION_ERROR")
        }
        throw error
    }

    if (generated.buffer.byteLength > MAX_GENERATED_IMAGE_SIZE_BYTES) throw new GeneratedImageTooLargeError()
    if (job) return { key: await job.save(generated), url: "", mimeType: generated.mimeType, referencesUsed: generated.referencesUsed }

    const key = `${input.storageKey ?? `ai/generated/${input.userId}/${Date.now()}`}.${getImageExtensionFromMimeType(generated.mimeType)}`
    await uploadFile(key, generated.buffer, generated.mimeType)
    log.info(
        { userId: input.userId, key, provider: settings.provider, model: settings.model, durationMs: generated.durationMs },
        "[ai] imagem gerada",
    )
    return { key, url: buildFileProxyUrl(key), mimeType: generated.mimeType, referencesUsed: generated.referencesUsed }
}
