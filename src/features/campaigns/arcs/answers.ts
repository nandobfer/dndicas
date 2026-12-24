import { z } from "zod"
import { ARC_LIMITS as L } from "./constants"

/** Respostas da IA (DND-141). Ela copia o que leu; quem soma, converte e confere o trecho é o código. */
const quote = z.string().trim().max(L.quote * 2).transform((text) => text.slice(0, L.quote))
const why = z.string().trim().max(1200).transform((text) => text.slice(0, 600))
const confidence = z.enum(["sure", "likely", "unsure"]).catch("unsure")
export const TIME_UNITS = ["hour", "day", "week", "month", "year"] as const
export type TimeUnit = (typeof TIME_UNITS)[number]

export const timeAnswerSchema = z.object({
    sessions: z
        .array(
            z.object({
                session: z.string(),
                /** Cada passagem de tempo que o texto conta. `count` nulo: passou, sem dizer quanto. */
                parts: z.array(z.object({ count: z.number().positive().max(100_000).nullable(), unit: z.enum(TIME_UNITS).catch("day"), approximate: z.boolean().catch(false), quote })).max(20),
                why,
                confidence,
            }),
        )
        .max(L.readPlays * 2),
})
export const hitAnswerSchema = z.object({ hits: z.array(z.object({ fact: z.string(), trigger: z.string(), quote, why, confidence })).max(200) })
export const ideasAnswerSchema = z.object({ ideas: z.array(z.string().trim().min(1).max(1500)).max(20) })
