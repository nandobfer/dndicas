/**
 * Provedores de IA (módulo PURO, usado pela tela e pelo servidor). DND-79: vêm do módulo `/ia` da biblioteca
 * `@nandobfer/integracoes` (os fixos — OpenCode, OpenCode Go, Gemini, Anthropic, OpenAI, DeepSeek, Command Code, JEV e
 * Vercel AI Gateway — e os customizados OpenAI compatible). O que fica no app é a geração de IMAGENS (agente
 * "Gerador de imagens").
 */

export * from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"

/** Provedores com modelos de IMAGEM (agente "Gerador de imagens"). */
export const AI_IMAGE_PROVIDER_IDS = ["gemini", "openai"] as const
export type AiImageProviderId = (typeof AI_IMAGE_PROVIDER_IDS)[number]

export const campaignRatios = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3"] as const
export type CampaignRatio = (typeof campaignRatios)[number]
export const gptImageSizes = { "1:1": "1024x1024", "3:2": "1536x1024", "2:3": "1024x1536" } as const
export function campaignImageRatios(provider: AiImageProviderId, model: string): CampaignRatio[] {
    if (provider === "gemini") return ["1:1", "16:9", "9:16", "4:3", "3:4"]
    return /^gpt-image/i.test(model) ? campaignRatios.filter((ratio) => ratio in gptImageSizes) : ["1:1"]
}

export function isAiImageProviderId(value: string): value is AiImageProviderId {
    return (AI_IMAGE_PROVIDER_IDS as readonly string[]).includes(value)
}

/**
 * Modelos de imagem que aceitam imagens de entrada (referência/edição): Gemini `*-image*` (nano banana) e OpenAI
 * `gpt-image-*`. Imagen e `dall-e-*` só geram a partir de texto. Módulo puro (usado também na tela).
 */
export function imageModelSupportsReferences(provider: AiImageProviderId, model: string): boolean {
    if (provider === "gemini") return /^gemini-.*image/i.test(model)
    return /^gpt-image/i.test(model)
}
