import { z } from "zod"

export const campaignSchema = z
    .object({
        name: z.string().trim().min(1, "Informe o nome da campanha.").max(80, "Use até 80 caracteres."),
        description: z.string().trim().max(2000).optional(),
    })
    .strict()
export const editCampaignSchema = campaignSchema.partial().refine((value) => Object.keys(value).length > 0, "Informe os dados a alterar.")
export const colorSchema = z
    .object({
        primaryColor: z
            .string()
            .regex(/^#[a-f\d]{6}$/i, "Escolha uma cor válida.")
            .toLowerCase(),
    })
    .strict()
export type CampaignInput = z.infer<typeof campaignSchema>
