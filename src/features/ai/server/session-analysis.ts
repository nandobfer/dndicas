import { sessionAnalysisSettings, defaults, type SessionAnalysisSettings } from "../session-analysis"
import type { AiFeatureAvailability } from "../types"
import { loadFeature, assertCatalog, persistFeature, normalizeProvider, availability } from "./settings"

export const SESSION_ANALYSIS_FEATURE = "session-analysis"

export const loadSessionAnalysis = () => loadFeature(SESSION_ANALYSIS_FEATURE, sessionAnalysisSettings, defaults)

/** Pode analisar agora? Sem `available`, `reason` explica (pt-BR, só para quem administra). */
export async function analysisAvailability(settings: SessionAnalysisSettings): Promise<AiFeatureAvailability> {
    if (!settings.analysis.enabled) return { available: false, reason: "Análise de sessões está desligada em Integrações › Agentes" }
    return availability(settings.analysis, '"Análise de sessões"')
}

export async function sessionAnalysisDto() {
    const loaded = await loadSessionAnalysis()
    return { ...loaded, availability: await analysisAvailability(loaded.settings) }
}

export async function saveSessionAnalysis(input: SessionAnalysisSettings, actor: string) {
    const analysis = normalizeProvider(input.analysis)
    await assertCatalog(analysis)
    await persistFeature(SESSION_ANALYSIS_FEATURE, { ...input, analysis }, actor, await loadSessionAnalysis())
    return sessionAnalysisDto()
}
