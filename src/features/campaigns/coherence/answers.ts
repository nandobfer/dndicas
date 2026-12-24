import { z } from "zod"
import { COHERENCE_LIMITS as L } from "./constants"

/** O que a IA pode responder na leitura (DND-143). Citação e código são conferidos depois. */
const text = (max: number) => z.string().trim().max(max * 4).transform((value) => (value.length > max ? `${value.slice(0, max - 1)}…` : value))
const code = z.string().trim().max(20)
const confidence = z.enum(["sure", "likely", "unsure"]).catch("unsure")
const claim = { quote: z.string().trim().min(1).max(L.quote * 4), why: text(L.excerpt), confidence }

export const sceneAnswerSchema = z.object({
    people: z.array(z.object({ person: code, passage: code, ...claim })).max(60).default([]),
    secrets: z.array(z.object({ secret: code, passage: code, ...claim })).max(60).default([]),
})
export const npcAnswerSchema = z.object({ clashes: z.array(z.object({ known: code, passage: code, ...claim })).max(40).default([]) })
export const questAnswerSchema = z.object({ needs: z.array(z.object({ step: code, person: code, why: text(L.excerpt), confidence })).max(80).default([]) })
export const simulationAnswerSchema = z.object({
    ideas: z.array(z.object({ group: z.enum(["consequence", "path"]), title: text(160).pipe(z.string().min(1)), text: text(L.excerpt).pipe(z.string().min(1)), quote: z.string().trim().min(1).max(L.quote * 4) })).max(20),
})
