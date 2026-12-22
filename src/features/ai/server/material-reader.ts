import { materialReaderSettings, defaults, OPENCODE_REFUSAL, type MaterialReaderSettings } from "../material-reader"
import type { AiFeatureAvailability } from "../types"
import { loadFeature, assertCatalog, persistFeature, normalizeProvider, availability } from "./settings"

export const MATERIAL_READER_FEATURE = "material-reader"

export const loadMaterialReader = () => loadFeature(MATERIAL_READER_FEATURE, materialReaderSettings, defaults)

/** Pode ler agora? Sem `available`, `reason` explica (pt-BR, só para quem administra). */
export async function readerAvailability(settings: MaterialReaderSettings): Promise<AiFeatureAvailability> {
    if (!settings.reader.enabled) return { available: false, reason: "Leitor de materiais está desligado em Integrações › Agentes" }
    if (settings.reader.provider === "opencode") return { available: false, reason: OPENCODE_REFUSAL }
    return availability(settings.reader, '"Leitor de materiais"')
}

export async function materialReaderDto() {
    const loaded = await loadMaterialReader()
    return { ...loaded, availability: await readerAvailability(loaded.settings) }
}

export async function saveMaterialReader(input: MaterialReaderSettings, actor: string) {
    const reader = normalizeProvider(input.reader)
    await assertCatalog(reader)
    await persistFeature(MATERIAL_READER_FEATURE, { ...input, reader }, actor, await loadMaterialReader())
    return materialReaderDto()
}
