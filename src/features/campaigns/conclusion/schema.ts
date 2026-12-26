import { z } from "zod"
import { journalObjectId } from "../journal/schema"
import { CONCLUSION_LIMITS as L, CONCLUSION_SECTIONS, STORY_CHOICES } from "./constants"

/** Pedidos do mestre sobre o desfecho (DND-173). */
const title = z.string().trim().min(1, "Dê um título ao texto.").max(L.title, `Use até ${L.title} caracteres no título.`)
const body = z.string().trim().min(1, "Escreva o texto.").max(L.body, `Use até ${L.body} caracteres.`)
const itemId = z.uuid()

export const storyChoiceSchema = z.strictObject({ choice: z.enum(STORY_CHOICES) })
export const conclusionSubjectSchema = z.strictObject({ kind: z.enum(["character", "npc"]), id: journalObjectId })
export type ConclusionSubject = z.infer<typeof conclusionSubjectSchema>

export const conclusionWriteSchema = z
    .strictObject({ section: z.enum(CONCLUSION_SECTIONS), subject: conclusionSubjectSchema.nullable().default(null), title, body })
    .superRefine(({ section, subject }, ctx) => {
        const expected = section === "epilogue" ? "character" : section === "npc" ? "npc" : null
        if ((subject?.kind ?? null) !== expected) ctx.addIssue({ code: "custom", path: ["subject"], message: expected === "character" ? "Escolha de qual personagem é o epílogo." : expected === "npc" ? "Escolha o NPC." : "Este texto não é de um personagem nem de um NPC." })
    })
export type ConclusionWriteInput = z.infer<typeof conclusionWriteSchema>
export const conclusionEditSchema = z.strictObject({ title, body })
export type ConclusionEditInput = z.infer<typeof conclusionEditSchema>

/** Publicar é sempre para alguém: "Só mestre" é o estado do rascunho. */
export const conclusionAudienceSchema = z
    .strictObject({ mode: z.enum(["party", "members"]), memberIds: z.array(journalObjectId).max(100).default([]) })
    .refine((value) => value.mode === "party" || value.memberIds.length > 0, "Escolha ao menos um destinatário.")
export type ConclusionAudience = z.infer<typeof conclusionAudienceSchema>
export const conclusionPublishSchema = z.strictObject({
    items: z
        .array(z.strictObject({ id: itemId, revision: z.number().int().min(1), audience: conclusionAudienceSchema }))
        .min(1, "Escolha ao menos um texto.")
        .max(L.batch)
        .refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length, "Há textos repetidos."),
})
export type ConclusionPublishInput = z.infer<typeof conclusionPublishSchema>
