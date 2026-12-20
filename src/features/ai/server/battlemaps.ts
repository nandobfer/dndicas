import { battlemapSettings, defaults, type BattlemapSettings } from "../battlemaps"
import { loadFeature, assertCatalog, persistFeature, normalizeProvider } from "./settings"
export const loadBattlemap = () => loadFeature("battlemaps", battlemapSettings, defaults)
export async function saveBattlemap(s: BattlemapSettings, actor: string) {
    for (const model of [s.plan, s.vision]) await assertCatalog(model)
    await persistFeature(
        "battlemaps",
        { ...s, plan: normalizeProvider(s.plan), vision: normalizeProvider(s.vision) },
        actor,
        await loadBattlemap(),
    )
    return loadBattlemap()
}
