import { z } from "zod"
import { DiceModifierPartSchema, DiceRollModeSchema, DiceTermSchema } from "@/features/dice-roller/schemas"
import type { DiceRollResponse } from "@/features/dice-roller/types"
import { MAX_DICE, MAX_PARTS, singleD20 } from "./composition"

const id = z.string().regex(/^[a-f\d]{24}$/)
export const visibilities = ["public", "private", "secret"] as const
export type Visibility = (typeof visibilities)[number]
/** Destino escolhido por quem rola. Ausente significa público; quem pode ler é decidido no servidor. */
export const destination = z.discriminatedUnion("visibility", [
    /** `member`: jogador escolhido pelo mestre. O jogador sempre envia ao mestre e não informa ninguém. */
    z.strictObject({ visibility: z.literal("private"), member: id.optional() }),
    z.strictObject({ visibility: z.literal("secret") }),
])
export type Destination = z.infer<typeof destination>
export const modifierPart = DiceModifierPartSchema.omit({ color: true })
    .strict()
    .refine((p) => p.value !== 0)
export const intent = z
    .strictObject({
        operation: z.uuid(),
        terms: z.array(DiceTermSchema.strict()).min(1).max(7),
        mode: DiceRollModeSchema,
        modifierParts: z.array(modifierPart).max(MAX_PARTS),
        /** Token selecionado por quem rola. Só indica a autoria; o nome sai do servidor. */
        as: z
            .string()
            .regex(/^[a-f\d]{24}$/)
            .optional(),
        to: destination.optional(),
    })
    .refine(
        ({ terms, mode }) =>
            new Set(terms.map((t) => t.dice)).size === terms.length &&
            terms.reduce((n, t) => n + t.quantity, 0) <= MAX_DICE &&
            (mode === "normal" || singleD20(terms)),
    )
export type Intent = z.infer<typeof intent>
/** Resposta a um pedido de teste. A fórmula, o autor e o destino saem do pedido gravado. */
export const answer = z.strictObject({ operation: z.uuid(), check: id })
export type Answer = z.infer<typeof answer>
export type Entry = {
    label?:string
    /** Ausente nas rolagens públicas. */
    visibility?: Exclude<Visibility, "public">
    /** Jogador que recebeu a rolagem privada do mestre. */
    with?: string
    /** Posição entre as rolagens que o próprio leitor pode ver. Não é a ordem interna: ela contaria as restritas. */
    sequence: number
    author: { memberId: string; name: string; primaryColor: string }
    sessionId?: string
    result: DiceRollResponse
}
/** Rolagem sem posição, para quem não a coloca no histórico. */
export type Roll = Omit<Entry, "sequence">
export type DiceEvent =
    /** Com `as`, a posição é a da perspectiva observada em "Ver como", e não a do histórico do mestre. */
    | { type: "dice-result"; entry: Entry; as?: string }
    /** Sem `entry`, a rolagem foi registrada mas o autor não pode ver o resultado (teste às cegas). */
    | { type: "dice-ack"; operation: string; entry?: Entry }
    | { type: "dice-refused"; operation: string }
