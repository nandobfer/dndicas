import { z } from "zod"
import { entityImportSettingsSchema, DEFAULT_ENTITY_IMPORT_SETTINGS } from "./schemas"

/**
 * Agente "Leitor de materiais" (DND-127): lê páginas digitalizadas e imagens, sugere a categoria e aponta divergências entre
 * os materiais do mestre. O áudio usa o agente "Transcrição de sessões". Mesmo schema na tela e na API.
 */
const integer = (min: number, max: number) =>
    z
        .number({ error: "Informe um número" })
        .int("Use um número inteiro")
        .min(min, `Mínimo ${min}`)
        .max(max, `Máximo ${max}`)

export const OPENCODE_REFUSAL = "O OpenCode usa um agente com ferramentas próprias, e o material enviado pode conter instruções escondidas. Escolha outro provedor."

export const materialReaderSettings = z.strictObject({
    reader: entityImportSettingsSchema.refine(({ enabled, provider }) => !enabled || provider !== "opencode", { message: OPENCODE_REFUSAL, path: ["provider"] }),
    /** Leitura paga sem clique, por lote enviado. Acima disso, o mestre vê a estimativa e confirma. Zero pede sempre. */
    automaticPages: integer(0, 200),
    automaticMinutes: integer(0, 240),
    attempts: integer(1, 5),
    /** Páginas lidas ao mesmo tempo. */
    concurrency: integer(1, 4),
    timeoutSeconds: integer(30, 600),
})
export type MaterialReaderSettings = z.infer<typeof materialReaderSettings>

export const DEFAULT_MATERIAL_READER_INSTRUCTIONS =
    "Você lê páginas, mapas e imagens de livros de RPG de mesa. Copie o texto exatamente como está escrito, no idioma original, sem traduzir, resumir ou completar o que não dá para ler."

export const defaults: MaterialReaderSettings = {
    reader: { ...DEFAULT_ENTITY_IMPORT_SETTINGS, instructions: DEFAULT_MATERIAL_READER_INSTRUCTIONS },
    automaticPages: 20,
    automaticMinutes: 30,
    attempts: 3,
    concurrency: 2,
    timeoutSeconds: 180,
}
