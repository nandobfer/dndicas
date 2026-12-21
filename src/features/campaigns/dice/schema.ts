import { z } from "zod"
import { DiceModifierPartSchema, DiceRollModeSchema, DiceTermSchema } from "@/features/dice-roller/schemas"
import type { DiceRollResponse } from "@/features/dice-roller/types"
import { MAX_DICE, MAX_PARTS, singleD20 } from "./composition"

export const intent = z
    .strictObject({
        operation: z.uuid(),
        terms: z.array(DiceTermSchema.strict()).min(1).max(7),
        mode: DiceRollModeSchema,
        modifierParts: z
            .array(
                DiceModifierPartSchema.omit({ color: true })
                    .strict()
                    .refine((p) => p.value !== 0),
            )
            .max(MAX_PARTS),
        /** Token selecionado por quem rola. Só indica a autoria; o nome sai do servidor. */
        as: z
            .string()
            .regex(/^[a-f\d]{24}$/)
            .optional(),
    })
    .refine(
        ({ terms, mode }) =>
            new Set(terms.map((t) => t.dice)).size === terms.length &&
            terms.reduce((n, t) => n + t.quantity, 0) <= MAX_DICE &&
            (mode === "normal" || singleD20(terms)),
    )
export type Intent = z.infer<typeof intent>
export type Entry = {
    label?:string
    sequence: number
    author: { memberId: string; name: string; primaryColor: string }
    sessionId?: string
    result: DiceRollResponse
}
export type DiceEvent =
    | { type: "dice-result"; entry: Entry }
    | { type: "dice-ack"; operation: string; entry: Entry }
    | { type: "dice-refused"; operation: string }
