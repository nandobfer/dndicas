import { z } from "zod"
import { MATERIAL_CATEGORIES, MATERIAL_LIMITS as L, MATERIAL_PRIORITIES } from "./constants"

const id = z.uuid()
/** Pasta relativa, com `/` entre os níveis; nada de subir de nível. */
export const folderSchema = z
    .string()
    .max(L.folder)
    .transform((value) =>
        value
            .replace(/\\/g, "/")
            .split("/")
            .map((part) => part.trim())
            .filter((part) => part && part !== "." && part !== "..")
            .join("/"),
    )
const title = z.string().trim().min(1, "Dê um nome ao material.").max(L.title)

export const reserveSchema = z.strictObject({
    batch: id,
    name: z.string().trim().min(1).max(L.name),
    folder: folderSchema.default(""),
    size: z.number().int().min(1, "O arquivo está vazio.").max(L.fileBytes, "O arquivo passa de 200 MB."),
    /** Nova versão deste material. */
    replace: id.optional(),
})
export type ReserveInput = z.infer<typeof reserveSchema>

export const textSchema = z.strictObject({ batch: id, title, folder: folderSchema.default(""), text: z.string().trim().min(1, "Cole algum texto.").max(L.textChars, "O texto passa de 1 milhão de caracteres."), replace: id.optional() })
export type TextInput = z.infer<typeof textSchema>

export const linkSchema = z.strictObject({
    batch: id,
    url: z
        .string()
        .trim()
        .max(L.url)
        .refine((value) => {
            try {
                return /^https?:$/.test(new URL(value).protocol)
            } catch {
                return false
            }
        }, "Informe um link que comece com http ou https."),
    folder: folderSchema.default(""),
    replace: id.optional(),
})
export type LinkInput = z.infer<typeof linkSchema>

export const materialPatchSchema = z
    .strictObject({ title: title.optional(), folder: folderSchema.optional(), category: z.enum(MATERIAL_CATEGORIES).optional(), priority: z.enum(MATERIAL_PRIORITIES).optional(), current: z.number().int().min(1).optional(), dismissSimilar: z.literal(true).optional() })
    .refine((value) => Object.keys(value).length > 0)
export type MaterialPatch = z.infer<typeof materialPatchSchema>

export const readSchema = z.strictObject({ versions: z.array(id).min(1).max(L.batchFiles) })
export const joinSchema = z.strictObject({ target: id })
export const decisionSchema = z.strictObject({ decision: z.enum(["a", "b", "none"]).nullable() })
export const searchSchema = z.object({ q: z.string().trim().min(L.queryMin).max(L.queryMax), material: id.optional(), version: z.coerce.number().int().min(1).optional(), category: z.enum(MATERIAL_CATEGORIES).optional() })

/** O que a IA de visão devolve para uma página ou imagem. */
export const visionSchema = z.strictObject({
    text: z.string().max(L.partChars),
    unreadable: z.boolean(),
    headings: z.array(z.string().max(200)).max(20),
    tables: z.array(z.string().max(200)).max(20),
    description: z.string().max(600),
    map: z.boolean(),
})
export type VisionOutput = z.infer<typeof visionSchema>

export const classifyOutputSchema = z.strictObject({ category: z.enum(MATERIAL_CATEGORIES) })
export const conflictOutputSchema = z.strictObject({
    conflicts: z.array(z.strictObject({ pair: z.string().regex(/^P\d{1,2}$/), topic: z.string().trim().min(1).max(160), quoteA: z.string().min(1).max(600), quoteB: z.string().min(1).max(600) })).max(30),
})
