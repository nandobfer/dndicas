import { z } from "zod"
import { PREP_LIMITS } from "../session-prep/constants"
import { ADAPT_TYPES } from "./adapt"

/** O que o mestre escolheu ao adaptar o restante (DND-178). Só diz o quê: a conta é refeita no servidor. */
const uuid = z.uuid()
const choice = z.string().refine((value) => {
    const [type, id, ...rest] = value.split(":")
    return !rest.length && (ADAPT_TYPES as readonly string[]).includes(type!) && uuid.safeParse(id).success
}, "Escolha uma das mudanças sugeridas.")

export const playAdaptSchema = z.strictObject({
    basis: z.string().min(1).max(100),
    choices: z.array(choice).max(PREP_LIMITS.scenes * 2),
    clues: z.array(z.strictObject({ id: uuid, sceneId: uuid })).max(PREP_LIMITS.scenes * PREP_LIMITS.blocks),
})
export type PlayAdaptInput = z.infer<typeof playAdaptSchema>
/** Desfazer o último ajuste: qual ele era, e sobre que conta o mestre decidiu. */
export const playUndoSchema = z.strictObject({ basis: playAdaptSchema.shape.basis, id: uuid })
export type PlayUndoInput = z.infer<typeof playUndoSchema>
