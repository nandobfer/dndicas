import { z } from "zod"
import { entityImportSettingsSchema, DEFAULT_ENTITY_IMPORT_SETTINGS } from "./schemas"

/**
 * Agente "Análise de sessões" (DND-103): resume a sessão transcrita, sugere feitos, destaques e mudanças no diário, sempre
 * como rascunho para o mestre revisar. As imagens usam o "Gerador de imagens". Mesmo schema na tela e na API.
 */
const integer = (min: number, max: number) =>
    z
        .number({ error: "Informe um número" })
        .int("Use um número inteiro")
        .min(min, `Mínimo ${min}`)
        .max(max, `Máximo ${max}`)

export const sessionAnalysisSettings = z.strictObject({
    analysis: entityImportSettingsSchema,
    /** Começa sozinha quando a transcrição termina (D2); desligada, o mestre inicia na página da sessão. */
    automatic: z.boolean(),
    /** Ilustrações geradas sem clique por sessão (D3), dentro da cota da campanha. Zero deixa tudo manual. */
    automaticImages: integer(0, 10),
    attempts: integer(1, 5),
    concurrency: integer(1, 4),
    timeoutSeconds: integer(30, 600),
})
export type SessionAnalysisSettings = z.infer<typeof sessionAnalysisSettings>

export const DEFAULT_SESSION_ANALYSIS_INSTRUCTIONS =
    "Você registra o que aconteceu em sessões de RPG de mesa, em português do Brasil. Seja fiel às falas: não invente fatos, nomes ou motivações e separe o que ocorreu do que foi só planejado, suposto ou dito fora do jogo."

export const defaults: SessionAnalysisSettings = {
    analysis: { ...DEFAULT_ENTITY_IMPORT_SETTINGS, instructions: DEFAULT_SESSION_ANALYSIS_INSTRUCTIONS },
    automatic: true,
    automaticImages: 3,
    attempts: 3,
    concurrency: 2,
    timeoutSeconds: 180,
}
