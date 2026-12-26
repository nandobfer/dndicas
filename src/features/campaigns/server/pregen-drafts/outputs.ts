import { z } from "zod"
import { ABILITY_LABEL_LIST } from "@/features/maddox/interview-scores"
import { updateBuildInput } from "@/features/maddox/server/character-build"
import { PREGEN_LIMITS as L, PREGEN_ROLES } from "../../pregens/constants"

/** O que cada etapa devolve. Os textos chegam inteiros: o que passa do limite é erro da resposta, nunca corte silencioso. */

const text = (max: number = L.text) => z.string().trim().max(max)
const optional = (max?: number) => text(max).nullish().transform((value) => value ?? "")

/** A composição, decidida com o que só o mestre sabe. Daqui, só códigos e a função seguem para texto público. */
export const groupOutput = z.object({
    members: z
        .array(z.object({ role: z.enum(PREGEN_ROLES), race: text(200).min(1), class: text(200).min(1), origin: text(200).min(1), secret: optional(2000) }))
        .min(1)
        .max(L.count),
})
export type GroupOutput = z.infer<typeof groupOutput>

const concept = text(400).min(1)
const hook = text(1000).min(1)
export const conceptOutput = z.object({
    members: z
        .array(z.object({ name: text(120).min(1), concept, hook, relations: z.array(z.object({ name: text(120).min(1), text: text(1000).min(1) })).max(L.count).default([]) }))
        .min(1)
        .max(L.count),
})
export type ConceptOutput = z.infer<typeof conceptOutput>
/** A troca do que saiu do catálogo. */
export const swapOutput = z.object({ race: optional(200), class: optional(200), origin: optional(200), concept, hook })

const score = z.number().int().min(3).max(18)
export const sheetOutput = z.object({
    atributos: z.object(Object.fromEntries(ABILITY_LABEL_LIST.map((label) => [label, score]))),
    bonus: z.object(Object.fromEntries(ABILITY_LABEL_LIST.map((label) => [label, z.number().int().min(0).max(2).nullish()]))),
    // Nível, raça, classe e origem já foram decididos pelo grupo. As escolhas passam pelo contrato do montador em `settleSheet`.
    escolhas: z.record(z.string(), z.unknown()),
})
export type SheetOutput = z.infer<typeof sheetOutput>
export const sheetChoices = updateBuildInput.omit({ nivel: true, raca: true, classe: true, origem: true })

export const storyOutput = z.object({
    history: text().min(1),
    personalityTraits: text(1500).min(1),
    ideals: text(1500).min(1),
    bonds: text(1500).min(1),
    flaws: text(1500).min(1),
    appearance: text(2000).min(1),
    age: optional(80),
    height: optional(80),
    weight: optional(80),
    eyes: optional(80),
    skin: optional(80),
    hair: optional(80),
    hook: text().min(1),
    relations: z.array(z.object({ name: text(120).min(1), text: text(1000).min(1) })).max(L.count).default([]),
    look: text(2000).min(1),
})
export type StoryOutput = z.infer<typeof storyOutput>

export const guideOutput = z.object({
    motivation: text().min(1),
    knowledge: text().min(1),
    secrets: text().min(1),
    roleplay: text().min(1),
    combat: text().min(1),
    ties: optional(),
    notes: optional(),
})
export type GuideOutput = z.infer<typeof guideOutput>
