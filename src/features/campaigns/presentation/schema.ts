import { z } from "zod"
import { PRESENTATION_LIMITS as L } from "./constants"

export const presentationDraftSchema = z.strictObject({
    synopsis: z.string().trim().max(L.synopsis, `Use até ${L.synopsis} caracteres na sinopse.`),
    style: z.string().trim().max(L.style, `Use até ${L.style} caracteres no estilo.`),
    show: z.strictObject({ duration: z.boolean(), level: z.boolean(), players: z.boolean() }),
})
export type PresentationDraft = z.infer<typeof presentationDraftSchema>
export const EMPTY_PRESENTATION: Readonly<PresentationDraft> = { synopsis: "", style: "", show: { duration: true, level: true, players: true } }

/** `fresh`: "Gerar outra". Sem ele, o mesmo pedido com os mesmos dados aproveita a resposta já paga. */
export const suggestRequestSchema = z.strictObject({ fresh: z.boolean().default(false) })
