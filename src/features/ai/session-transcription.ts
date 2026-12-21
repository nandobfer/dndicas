import { z } from "zod"
import { AI_TRANSCRIPTION_MODES, AI_TRANSCRIPTION_PROVIDER_IDS, supportsTranscriptionMode, isDedicatedTranscriptionModel } from "@/lib/ai/transcription-providers"
import { entityImportSettingsSchema, DEFAULT_ENTITY_IMPORT_SETTINGS } from "./schemas"

/**
 * Agente "Transcrição de sessões" (DND-101): transcreve as faixas gravadas das sessões das campanhas e sugere quem foi
 * interpretado nas falas do mestre. Mesmo schema na tela (Integrações › Agentes) e na API.
 */

const provider = z.enum(AI_TRANSCRIPTION_PROVIDER_IDS, { error: "Provedor sem transcrição" })
export const transcriptionChoiceSchema = z.strictObject({
    provider: provider.nullable(),
    model: z.string().trim().max(200).nullable(),
    modo: z.enum(AI_TRANSCRIPTION_MODES),
})
const integer = (min: number, max: number) =>
    z
        .number({ error: "Informe um número" })
        .int("Use um número inteiro")
        .min(min, `Mínimo ${min}`)
        .max(max, `Máximo ${max}`)

function checkChoice(value: z.infer<typeof transcriptionChoiceSchema>, ctx: z.RefinementCtx, path: (string | number)[]) {
    if (!value.provider) return ctx.addIssue({ code: "custom", path: [...path, "provider"], message: "Selecione o provedor" })
    if (!value.model) return ctx.addIssue({ code: "custom", path: [...path, "model"], message: "Selecione o modelo" })
    if (!supportsTranscriptionMode(value.provider, value.modo))
        return ctx.addIssue({ code: "custom", path: [...path, "modo"], message: "O provedor não transcreve neste modo" })
    if (value.modo === "dedicado" && !isDedicatedTranscriptionModel(value.provider, value.model))
        ctx.addIssue({ code: "custom", path: [...path, "model"], message: "Escolha um modelo de transcrição do provedor" })
}

export const sessionTranscriptionSchema = z
    .strictObject({
        enabled: z.boolean(),
        ...transcriptionChoiceSchema.shape,
        fallbacks: z.array(transcriptionChoiceSchema).max(5, "Até 5 reservas"),
        timeoutSeconds: integer(10, 300),
        attempts: integer(1, 5),
        concurrency: integer(1, 4),
        maxMinutesPerSession: integer(1, 1440),
    })
    .superRefine((value, ctx) => {
        if (!value.enabled) return
        checkChoice(value, ctx, [])
        value.fallbacks.forEach((item, index) => checkChoice(item, ctx, ["fallbacks", index]))
    })

export const sessionTranscriptionSettings = z.strictObject({
    transcription: sessionTranscriptionSchema,
    attribution: entityImportSettingsSchema,
})
export type SessionTranscriptionSettings = z.infer<typeof sessionTranscriptionSettings>
export type TranscriptionSettings = SessionTranscriptionSettings["transcription"]

export const DEFAULT_ATTRIBUTION_INSTRUCTIONS =
    "Indique quem foi interpretado em cada fala do mestre: a narração ou um dos personagens e NPCs da lista. Na dúvida, responda desconhecido."

export const defaults: SessionTranscriptionSettings = {
    transcription: {
        enabled: false,
        provider: null,
        model: null,
        modo: "dedicado",
        fallbacks: [],
        timeoutSeconds: 90,
        attempts: 3,
        concurrency: 2,
        maxMinutesPerSession: 600,
    },
    attribution: { ...DEFAULT_ENTITY_IMPORT_SETTINGS, instructions: DEFAULT_ATTRIBUTION_INSTRUCTIONS },
}
