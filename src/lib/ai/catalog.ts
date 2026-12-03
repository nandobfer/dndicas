import { getIntegration } from "@/lib/integrations/config"
import type { IntegrationId } from "@/lib/integrations/catalog"
import type { AiImageProviderId, AiModelDto } from "./providers"

/**
 * Catálogo dos provedores de IA (SOMENTE servidor). DND-79: situação dos provedores, modelos, agentes e skills vêm do
 * módulo `/ia` da biblioteca `@nandobfer/integracoes`; o app só acrescenta os modelos de IMAGEM (Gerador de imagens).
 * Os módulos de cada provedor (e as SDKs) entram sob demanda.
 */
export * from "@nandobfer/integracoes/modules/integrations/ia/ai/catalog"

const IMAGE_INTEGRATION: Record<AiImageProviderId, IntegrationId> = { gemini: "ai_gemini", openai: "ai_openai" }
const CACHE_MS = 2 * 60_000
const imageCache = new Map<string, { at: number; value: AiModelDto[] }>()

/** Modelos de IMAGEM do provedor (Gemini e OpenAI), com cache curto por configuração (`version` da integração). */
export async function listAiImageModels(providerId: AiImageProviderId, options: { fresh?: boolean; signal?: AbortSignal } = {}): Promise<AiModelDto[]> {
    const { version } = await getIntegration(IMAGE_INTEGRATION[providerId])
    const key = `image-models:${providerId}:${version}`
    const hit = imageCache.get(key)
    if (!options.fresh && hit && Date.now() - hit.at < CACHE_MS) return hit.value
    const value = await (await import("./image")).IMAGE_MODEL_LISTERS[providerId](options.signal)
    imageCache.set(key, { at: Date.now(), value })
    return value
}
