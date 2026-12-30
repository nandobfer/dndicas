import { z } from "zod"
import { REFERENCE_PATTERN, SECRET_PATTERN } from "../login-contract"

const reference = z.string().regex(REFERENCE_PATTERN, "Pedido inválido")
const secret = z.string().regex(SECRET_PATTERN, "Prova inválida")

export const startSchema = z.strictObject({ challenge: secret })
export const proofSchema = z.strictObject({ reference, proof: secret })
export const decisionSchema = z.strictObject({ reference, decision: z.enum(["approve", "deny"]), confirmation: z.string().min(1).max(2048) })
/** Corpo do Auth.js: vem com os campos próprios dele. */
export const exchangeSchema = z.object({ reference, proof: secret })
