import { z } from "zod"
import { characterOptionsSchema } from "./character-options"
import { campaignDefaultsSchema, campaignFormatSchema } from "./format/schema"

export const campaignSchema = z
    .object({
        name: z.string().trim().min(1, "Informe o nome da campanha.").max(80, "Use até 80 caracteres."),
        description: z.string().trim().max(2000).optional(),
        format: campaignFormatSchema.optional(),
        defaults: campaignDefaultsSchema.optional(),
    })
    .strict()
/**
 * Na edição, `defaults` traz só os campos mudados: os outros ficam como estão agora, e não como estavam ao abrir o formulário.
 * `characterOptions` segue a mesma regra, opção por opção.
 */
export const editCampaignSchema = campaignSchema
    .partial()
    .extend({ defaults: campaignDefaultsSchema.partial().optional(), characterOptions: characterOptionsSchema.optional() })
    .refine(({ defaults, ...rest }) => Object.keys({ ...rest, ...defaults }).length > 0, "Informe os dados a alterar.")
export const colorSchema = z
    .object({
        primaryColor: z
            .string()
            .regex(/^#[a-f\d]{6}$/i, "Escolha uma cor válida.")
            .toLowerCase(),
    })
    .strict()
export type CampaignInput = z.infer<typeof campaignSchema>
export type CampaignEdit = z.infer<typeof editCampaignSchema>
