import { z } from "zod"
import { DIVERGENCE_LIMITS as L, MATCH_WAYS, VERDICTS } from "./constants"

/** Pedidos da tela e respostas da IA (DND-133). Módulo puro. */
const key = z.string().min(1).max(400)

/** `clear`: volta a valer o que a revisão ou a IA disse. */
export const matchDecisionSchema = z.discriminatedUnion("action", [
    z.strictObject({ action: z.literal("set"), factId: key, unitId: z.uuid().nullable(), way: z.enum(MATCH_WAYS).default("is") }),
    z.strictObject({ action: z.literal("clear"), factId: key }),
])
export const verdictDecisionSchema = z.strictObject({ key, verdict: z.enum(VERDICTS).nullable() })
export const divergenceAutoSchema = z.strictObject({ auto: z.boolean() })
export type MatchDecisionInput = z.input<typeof matchDecisionSchema>
export type VerdictDecisionInput = z.infer<typeof verdictDecisionSchema>

/** A IA responde com códigos curtos; o que não foi oferecido a ela é descartado depois, pelo servidor. */
const why = z.string().trim().min(1).transform((text) => text.slice(0, L.text))
// Uma certeza que a IA não pode ter vale como a maior que ela pode.
const confidence = z.enum(["possible", "likely", "sure"]).catch("possible").transform((value) => (value === "possible" ? "possible" as const : "likely" as const))
export const matchAnswerSchema = z.object({
    links: z.array(z.object({ fact: z.string(), item: z.string(), way: z.enum(MATCH_WAYS).catch("replaces"), confidence, why })).max(200),
})
export const effectAnswerSchema = z.object({
    effects: z.array(z.object({ fact: z.string(), item: z.string(), contradicts: z.boolean().catch(false), confidence, why })).max(200),
})
