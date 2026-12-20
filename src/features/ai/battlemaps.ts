import { z } from "zod"
import { entityImportSettingsSchema, DEFAULT_ENTITY_IMPORT_SETTINGS } from "./schemas"
const limit = z.int().min(0).max(10000)
export const battlemapSettings = z.strictObject({
    plan: entityImportSettingsSchema,
    vision: entityImportSettingsSchema,
    campaign: limit,
    user: limit,
})
export type BattlemapSettings = z.infer<typeof battlemapSettings>
export const defaults: BattlemapSettings = {
    plan: { ...DEFAULT_ENTITY_IMPORT_SETTINGS, instructions: "Planeje ambientes de RPG conectados e jogáveis." },
    vision: { ...DEFAULT_ENTITY_IMPORT_SETTINGS, instructions: "Diferencie as paredes da decoração e das linhas de grade." },
    campaign: 20,
    user: 20,
}
