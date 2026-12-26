import { z } from "zod"
import { PLAN_LIMITS } from "../plan/constants"
import { READY_LEVELS, READY_LIMITS as L } from "./constants"

/** `script`, `cast:<participante>`, `place:<cena>`, `encounter:<bloco>` ou `document:<bloco>:<linha>`. */
const key = z.string().regex(/^(script|(cast|place|encounter):[0-9a-f-]{36}|document:[0-9a-f-]{36}:[0-9a-f-]{36})$/, "Confira o que foi escolhido.")

/** `stamp`: a versão que o mestre tinha na tela. Se algo mudou depois, a conferência não vale. */
export const readyCheckSchema = z.strictObject({ key, stamp: z.string().min(1).max(64) })
export type ReadyCheckInput = z.infer<typeof readyCheckSchema>

const shape = {
    level: z.enum(READY_LEVELS),
    /** Nulo: a sessão inteira. */
    scenes: z.array(z.uuid()).min(1, "Escolha uma cena.").max(PLAN_LIMITS.nodes).nullable(),
    /** Só estes itens: "Tentar de novo" em um deles ou "Gerar só o que falta". */
    only: z.array(key).min(1).max(L.only).optional(),
}
export const readyEstimateSchema = z.strictObject(shape)
export type ReadyScope = z.infer<typeof readyEstimateSchema>
export const readyStartSchema = z.strictObject({ ...shape, /** Nulo: sem teto. */ limitUsd: z.number().min(0).max(L.maxUsd, `O teto vai até US$ ${L.maxUsd}.`).nullable(), /** Até uma chamada extra por planta que vier com erro. */ repair: z.boolean().optional() })
export type ReadyStartInput = z.infer<typeof readyStartSchema>
