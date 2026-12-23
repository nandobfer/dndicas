import { z } from "zod"
import { OPENCODE_REFUSAL } from "./material-reader"
import { entityImportSettingsSchema, DEFAULT_ENTITY_IMPORT_SETTINGS } from "./schemas"

/**
 * Agente "Estruturador de campanhas" (DND-128): transforma os materiais e a ideia do mestre em história, roteiro e fichas, sempre
 * como proposta para revisar, e identifica entidades num texto do diário. Mesmo schema na tela e na API.
 */
const integer = (min: number, max: number) =>
    z
        .number({ error: "Informe um número" })
        .int("Use um número inteiro")
        .min(min, `Mínimo ${min}`)
        .max(max, `Máximo ${max}`)

export const campaignStructurerSettings = z.strictObject({
    structurer: entityImportSettingsSchema.refine(({ enabled, provider }) => !enabled || provider !== "opencode", { message: OPENCODE_REFUSAL, path: ["provider"] }),
    attempts: integer(1, 5),
    /** Etapas independentes ao mesmo tempo. */
    concurrency: integer(1, 4),
    timeoutSeconds: integer(30, 900),
})
export type CampaignStructurerSettings = z.infer<typeof campaignStructurerSettings>

export const DEFAULT_CAMPAIGN_STRUCTURER_INSTRUCTIONS =
    "Você ajuda um mestre de RPG de mesa a preparar a campanha, em português do Brasil. Respeite o que o mestre escreveu e o que está nos materiais dele; quando precisar completar, deixe claro que é sugestão sua."

export const defaults: CampaignStructurerSettings = {
    structurer: { ...DEFAULT_ENTITY_IMPORT_SETTINGS, instructions: DEFAULT_CAMPAIGN_STRUCTURER_INSTRUCTIONS },
    attempts: 3,
    concurrency: 2,
    timeoutSeconds: 300,
}
