import { vi } from "vitest"
import type { SessionAnalysisSettings } from "@/features/ai/session-analysis"

/** Só o que as fábricas de `vi.mock` usam: não pode importar o worker, que depende destes mocks. */
export const generate = vi.fn()
export const ai = { settings: null as SessionAnalysisSettings | null }
export const stream = { generateAiText: generate }
export const analysisServer = {
    loadSessionAnalysis: async () => ({ settings: ai.settings, isDefault: false, updatedAt: null }),
    analysisAvailability: async (s: SessionAnalysisSettings) => ({ available: s.analysis.enabled, reason: null }),
}
