import { z } from "zod"
import { entityImportSettingsSchema, DEFAULT_ENTITY_IMPORT_SETTINGS } from "./schemas"
export const battlemapSettings = z.strictObject({
    plan: entityImportSettingsSchema,
    vision: entityImportSettingsSchema,
})
export type BattlemapSettings = z.infer<typeof battlemapSettings>
// DND-115: os antigos limites internos (`campaign`/`user`) são ignorados na leitura, sem invalidar modelos e instruções.
export const storedBattlemapSettings = z.preprocess((value) => {
    if (!value || typeof value !== "object") return value
    const { campaign: _campaign, user: _user, ...rest } = value as Record<string, unknown>
    return rest
}, battlemapSettings) as unknown as z.ZodType<BattlemapSettings>
export const defaults: BattlemapSettings = {
    plan: { ...DEFAULT_ENTITY_IMPORT_SETTINGS, instructions: "Planeje ambientes de RPG conectados e jogáveis." },
    vision: { ...DEFAULT_ENTITY_IMPORT_SETTINGS, instructions: "Diferencie as paredes da decoração e das linhas de grade." },
}
