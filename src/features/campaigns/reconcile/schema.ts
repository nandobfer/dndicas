import { z } from "zod"
import { PLAN_LIMITS } from "../plan/constants"
import { RECONCILE_LIMITS as L } from "./constants"

/** Contratos dos ajustes (DND-134): o que a tela envia e o que a IA pode devolver. Módulo puro. */

const uuid = z.uuid()
/** Resumo do item como o mestre o viu: se algo mudou desde então, nada é gravado. */
const stamp = z.string().regex(/^[a-f0-9]{16}$/)
const seen = z.strictObject({ id: uuid, stamp })
const unique = <T extends { id: string }>(rows: T[]) => new Set(rows.map((row) => row.id)).size === rows.length
const batch = z.array(seen).min(1, "Escolha um item.").max(L.items).refine(unique, "Há itens repetidos.")
const fields = z.record(z.string().max(80), z.string().max(PLAN_LIMITS.story)).refine((value) => Object.keys(value).length <= 60)

export const proposeSchema = z.strictObject({ places: z.array(uuid).min(1, "Escolha o que revisar.").max(L.places) })
export const anotherSchema = z.strictObject({ item: seen, guidance: z.string().trim().max(L.guidance, `Use até ${L.guidance} caracteres.`) })
export const decideSchema = z.discriminatedUnion("action", [
    /** `fields`: o texto final, quando o mestre o mudou ou resolveu um conflito. */
    z.strictObject({ action: z.literal("accept"), items: batch, fields: fields.optional() }).refine((value) => !value.fields || value.items.length === 1, "Edite um item por vez."),
    z.strictObject({ action: z.enum(["reject", "reopen", "keep", "protect", "unprotect"]), items: batch }),
])
export type DecideInput = z.infer<typeof decideSchema>
export const applySchema = z.strictObject({ items: batch })
/** `overwrite`: o que foi editado depois da aplicação e, mesmo assim, deve voltar ao texto de antes. */
export const undoSchema = z.strictObject({ stamp, overwrite: z.array(z.string().max(160)).max(L.items * 20) })
export const reuseSchema = z.strictObject({
    source: z.strictObject({ from: z.enum(["shelf", "plan"]), id: uuid }),
    sessionId: uuid,
    /** Só para um encontro: a cena que o recebe. */
    sceneId: uuid.nullable(),
})
export type ReuseInput = z.infer<typeof reuseSchema>

const row = z.object({
    item: z.string(),
    action: z.enum(["adapt", "keep", "archive"]),
    why: z.string().transform((text) => text.trim().slice(0, L.reason)),
    causes: z.array(z.string()).nullish().transform((list) => list ?? []),
    fields: z.array(z.object({ field: z.union([z.string(), z.number()]).transform(String), text: z.string() })).nullish().transform((list) => list ?? []),
})
/** Uma linha malformada sai sozinha; as outras continuam valendo. */
export const adaptOutput = z.object({ items: z.array(z.unknown()).max(200).transform((rows) => rows.flatMap((value) => row.safeParse(value).data ?? [])) })
export type AdaptRow = z.infer<typeof row>
