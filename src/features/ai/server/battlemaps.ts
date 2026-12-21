import { storedBattlemapSettings, defaults, type BattlemapSettings } from "../battlemaps"
import { loadFeature, assertCatalog, persistFeature, normalizeProvider, availability } from "./settings"
export const loadBattlemap = () => loadFeature("battlemaps", storedBattlemapSettings, defaults)
/** Configuração com a disponibilidade de cada etapa, para a aba Integrações → Agentes → Battlemaps (DND-115). */
export async function battlemapDto() {
    const loaded = await loadBattlemap()
    const stage = async (s: BattlemapSettings["plan"], label: string) =>
        s.enabled ? availability(s, label) : { available: false, reason: "Etapa desligada. Ligue a chave para usá-la." }
    return {
        ...loaded,
        availability: {
            plan: await stage(loaded.settings.plan, '"Planta" de Battlemaps'),
            vision: await stage(loaded.settings.vision, '"Detecção e conferência" de Battlemaps'),
        },
    }
}
export async function saveBattlemap(s: BattlemapSettings, actor: string) {
    for (const model of [s.plan, s.vision]) await assertCatalog(model)
    await persistFeature(
        "battlemaps",
        { ...s, plan: normalizeProvider(s.plan), vision: normalizeProvider(s.vision) },
        actor,
        await loadBattlemap(),
    )
    return battlemapDto()
}
