import { z } from "zod"
import { PREGEN_LIMITS as L, PREGEN_PARTS, PREGEN_ROLES } from "./constants"

const objectId = z.string().regex(/^[a-f\d]{24}$/)
const between = (last: number) => {
    const message = `De 1 a ${last}.`
    return z.number(message).int(message).min(1, message).max(last, message)
}
const text = (max: number) => z.string().trim().max(max, `Use até ${max} caracteres.`)

export const pregenEstimateSchema = z.strictObject({ count: between(L.count), portraits: z.boolean() })
export const pregenRequestSchema = z
    .strictObject({
        operation: z.uuid(),
        count: between(L.count),
        level: between(L.level),
        idea: text(L.idea).default(""),
        /** Ideia para cada personagem, na ordem. Vazia: a IA decide. */
        ideas: z.array(text(L.memberIdea)).max(L.count).default([]),
        portraits: z.boolean(),
    })
    .refine((value) => value.ideas.length <= value.count, "Há mais ideias do que personagens.")
export type PregenRequest = z.infer<typeof pregenRequestSchema>

export const pregenRedoSchema = z.strictObject({ part: z.enum(PREGEN_PARTS), guidance: text(L.guidance).default("") })
export const pregenApproveSchema = z.strictObject({
    /** Identifica o pedido. O reenvio leva o mesmo, para não contar outro resultado. */
    operation: z.uuid(),
    items: z
        .array(
            z.strictObject({
                id: z.uuid(),
                revision: z.number().int().min(1),
                /** Versão da ficha que o mestre conferiu. */
                sheet: z.number().int().min(1),
                /** O mestre escolheu usar sem retrato. */
                withoutPortrait: z.boolean().default(false),
                /** O retrato está marcado como "Só mestre", e o mestre confirmou que os jogadores podem vê-lo. */
                exposure: z.boolean().default(false),
            }),
        )
        .min(1)
        .max(60),
})
export type PregenApproval = z.infer<typeof pregenApproveSchema>

const field = text(L.text).default("")
export const relationSchema = z.strictObject({ name: z.string().trim().min(1).max(120), text: text(1000) })
export const publicBriefSchema = z.strictObject({
    concept: text(400).default(""),
    role: z.enum(PREGEN_ROLES).nullable().default(null),
    /** Por que está na aventura, no que os outros podem saber. */
    hook: field,
    relations: z.array(relationSchema).max(L.count).default([]),
})
export const holderBriefSchema = z.strictObject({ motivation: field, knowledge: field, secrets: field, roleplay: field, combat: field })
export const masterBriefSchema = z.strictObject({ ties: field, notes: field })
/** O que o mestre salva pelo editor: só os blocos que vieram mudam. */
export const briefPatchSchema = z
    .strictObject({ public: publicBriefSchema, holder: holderBriefSchema, master: masterBriefSchema })
    .partial()
    .refine((value) => Object.keys(value).length > 0, "Nada a salvar.")

export type PublicBrief = z.infer<typeof publicBriefSchema>
export type HolderBrief = z.infer<typeof holderBriefSchema>
export type MasterBrief = z.infer<typeof masterBriefSchema>
export type BriefPatch = z.infer<typeof briefPatchSchema>
export const refSchema = z.strictObject({ id: objectId, name: z.string().min(1).max(200) })
