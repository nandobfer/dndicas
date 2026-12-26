import { z } from "zod"
import { aiShape } from "../structure/schema"
import { CONCLUSION_LIMITS as L } from "./constants"

/** O que a IA pode responder (DND-173). Os códigos e as citações são conferidos depois. */
const { name, prose, optional, codes } = aiShape
const text = { title: name(L.title), text: prose, facts: codes(L.sources) }
export const conclusionAnswerSchema = z.object({
    summary: z.object(text).nullish().catch(null),
    consequences: optional(z.object(text), 12),
    npcs: optional(z.object({ npc: z.string(), ...text }), L.npcs),
    moments: optional(z.object(text), 12),
    epilogues: optional(z.object({ character: z.string(), ...text }), 40),
})
export type ConclusionAnswer = z.infer<typeof conclusionAnswerSchema>
