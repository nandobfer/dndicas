import { z } from "zod"
import { CHANNEL_ID_PATTERN, CLIENT_ID_PATTERN, NONCE_PATTERN } from "./constants"

/** Normaliza uma origem (`https://host[:porta]`, sem caminho); `null` se não for uma origem http(s). */
export function normalizeOrigin(value: string): string | null {
    try {
        const url = new URL(value.trim())
        if (url.protocol !== "https:" && url.protocol !== "http:") return null
        if ((url.pathname && url.pathname !== "/") || url.search || url.hash || url.username || url.password) return null
        return url.origin
    } catch {
        return null
    }
}

const originSchema = z.string().trim().min(1).max(300).transform((value, ctx) => {
    const origin = normalizeOrigin(value)
    if (!origin) {
        ctx.addIssue({ code: "custom", message: `Origem inválida: informe só o endereço, como https://bardin.exemplo.com` })
        return z.NEVER
    }
    return origin
})

const originsSchema = z.array(originSchema).max(20, "Informe no máximo 20 origens").transform((list) => [...new Set(list)])

export const clientIdSchema = z.string().trim().regex(CLIENT_ID_PATTERN, "Use de 3 a 40 letras minúsculas, números ou hífens, começando e terminando com letra ou número")

export const createExternalAppSchema = z.object({
    clientId: clientIdSchema,
    name: z.string().trim().min(2, "Informe o nome do app").max(80),
    allowedOrigins: originsSchema.default([]),
})

export const updateExternalAppSchema = z
    .object({
        version: z.number().int().min(1),
        name: z.string().trim().min(2, "Informe o nome do app").max(80).optional(),
        allowedOrigins: originsSchema.optional(),
        active: z.boolean().optional(),
    })
    .refine((value) => value.name !== undefined || value.allowedOrigins !== undefined || value.active !== undefined, { message: "Nada para alterar" })

export const consentRequestSchema = z.object({
    app: clientIdSchema,
    channelId: z.string().trim().regex(CHANNEL_ID_PATTERN, "Canal inválido"),
    nonce: z.string().trim().regex(NONCE_PATTERN, "Nonce inválido"),
})

export const handoffRequestSchema = consentRequestSchema.extend({
    consentToken: z.string().trim().min(1, "Confirme a conexão pela página do Dungeons & Dicas.").max(2048),
})

export const exchangeRequestSchema = z.object({
    handoffToken: z.string().trim().min(1).max(2048),
})

export type CreateExternalAppInput = z.infer<typeof createExternalAppSchema>
export type UpdateExternalAppInput = z.infer<typeof updateExternalAppSchema>
