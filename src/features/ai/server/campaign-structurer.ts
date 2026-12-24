import { campaignStructurerSettings, defaults, type CampaignStructurerSettings } from "../campaign-structurer"
import { OPENCODE_REFUSAL } from "../material-reader"
import type { AiFeatureAvailability } from "../types"
import { loadFeature, assertCatalog, persistFeature, normalizeProvider, availability } from "./settings"

export const CAMPAIGN_STRUCTURER_FEATURE = "campaign-structurer"

export const loadCampaignStructurer = () => loadFeature(CAMPAIGN_STRUCTURER_FEATURE, campaignStructurerSettings, defaults)

/** Pode estruturar agora? Sem `available`, `reason` explica (pt-BR, só para quem administra). */
export async function structurerAvailability(settings: CampaignStructurerSettings): Promise<AiFeatureAvailability> {
    if (!settings.structurer.enabled) return { available: false, reason: "Estruturador de campanhas está desligado em Integrações › Agentes" }
    if (settings.structurer.provider === "opencode") return { available: false, reason: OPENCODE_REFUSAL }
    return availability(settings.structurer, '"Estruturador de campanhas"')
}

/** Janela de contexto do modelo, em tokens; `null` quando o provedor não a informa. */
export async function structurerWindow({ structurer: { provider, model } }: CampaignStructurerSettings): Promise<number | null> {
    if (!provider || !model) return null
    const { listAiModels } = await import("@/lib/ai/catalog")
    return (await listAiModels(provider)).find((row) => row.id === model)?.contextWindow ?? null
}

export async function campaignStructurerDto() {
    const loaded = await loadCampaignStructurer()
    return { ...loaded, availability: await structurerAvailability(loaded.settings) }
}

export async function saveCampaignStructurer(input: CampaignStructurerSettings, actor: string) {
    const structurer = normalizeProvider(input.structurer)
    await assertCatalog(structurer)
    await persistFeature(CAMPAIGN_STRUCTURER_FEATURE, { ...input, structurer }, actor, await loadCampaignStructurer())
    return campaignStructurerDto()
}
