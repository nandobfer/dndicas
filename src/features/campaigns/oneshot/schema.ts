import { z } from "zod"
import { READY_LEVELS } from "../ready/constants"
import { structureStartSchema } from "../structure/schema"
import { ONE_SHOT_LIMITS as L } from "./constants"

/** Contratos de "Preparar one-shot" (DND-174). */

const limit = z.number().min(0).max(L.maxUsd, `O teto vai até US$ ${L.maxUsd}.`).nullable()

const shape = {
    level: z.enum(READY_LEVELS),
    /** De que a história nasce. Nulo: a proposta que já existe continua valendo. */
    story: structureStartSchema.nullable(),
}
export const oneShotEstimateSchema = z.strictObject(shape)
export type OneShotScope = z.infer<typeof oneShotEstimateSchema>
export const oneShotStartSchema = z.strictObject({ ...shape, /** Nulo: sem teto. */ limitUsd: limit })
export type OneShotStartInput = z.infer<typeof oneShotStartSchema>
/** O teto novo da rodada que parou por causa dele. */
export const oneShotBudgetSchema = z.strictObject({ limitUsd: limit })
export type OneShotBudgetInput = z.infer<typeof oneShotBudgetSchema>
