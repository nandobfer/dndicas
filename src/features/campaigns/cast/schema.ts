import { z } from "zod"
import { createMonsterSchema, npcParamSchema } from "@/features/monsters/api/validation"
import { CAST_LIMITS as L, IMAGE_KINDS, PREPARE_IMAGES } from "./constants"
import { TOKEN_SIDE } from "./token-size"

/** Contratos do elenco da sessão (DND-135): o que a tela envia e o que a IA pode devolver. */
const objectId = z.string().regex(/^[a-f0-9]{24}$/)
const revision = z.number().int().min(1)

export const sheetChoiceSchema = z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("linked"), npcId: objectId }),
    z.strictObject({ kind: z.enum(["catalog", "variant"]), id: objectId }),
    z.strictObject({ kind: z.literal("ai") }),
])
/** Participantes com a revisão que o mestre viu ao confirmar. */
const seenItems = (none: string, many: string) =>
    z
        .array(z.strictObject({ id: z.uuid(), revision }))
        .min(1, none)
        .max(L.batch, many)
        .refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length, "O mesmo participante veio duas vezes.")
export const castPrepareSchema = z.strictObject({
    items: seenItems("Escolha quem preparar.", `Prepare até ${L.batch} participantes por vez.`),
    images: z.enum(PREPARE_IMAGES),
    /** O mestre pediu outra tentativa de acertar as contas destas fichas. */
    fix: z.literal(true).optional(),
})
export type CastPrepareInput = z.infer<typeof castPrepareSchema>

const guidance = z.string().trim().max(L.guidance, `Use até ${L.guidance} caracteres.`)
const permissions = z.strictObject({ read: z.boolean(), edit: z.boolean(), move: z.boolean() }).refine((value) => value.read || !value.edit, "Quem edita precisa poder ver a ficha.")
export const castUpdateSchema = z
    .strictObject({
        /** Nulo: a quantidade do roteiro. */
        count: z.number().int().min(1).max(L.count, `Um grupo pode ter até ${L.count} fichas.`).nullable(),
        /** Quem é: um registro da campanha, ou nulo para alguém novo. */
        entry: objectId.nullable(),
        sheet: sheetChoiceSchema,
        keep: z.boolean(),
        hp: z.enum(["average", "roll"]),
        guidance,
        image: z
            .strictObject({ kind: z.enum(IMAGE_KINDS), assetId: objectId.nullable(), prompt: z.string().trim().max(2000, "Use até 2000 caracteres.") })
            .refine((value) => (value.kind === "library" || value.kind === "attachment") === (value.assetId !== null), "Escolha a imagem."),
        token: z.strictObject({ name: z.string().trim().min(1).max(L.name).nullable(), side: z.number().min(TOKEN_SIDE.min).max(TOKEN_SIDE.max).nullable(), hidden: z.boolean() }),
        control: z.strictObject({ memberId: objectId.nullable(), permissions }),
    })
    .partial()
    .refine((value) => Object.keys(value).length > 0, "Nada mudou.")
export type CastUpdateInput = z.infer<typeof castUpdateSchema>

export const castRewriteSchema = z.strictObject({ guidance, sheet: z.discriminatedUnion("kind", [sheetChoiceSchema.options[1], sheetChoiceSchema.options[2]]).optional() })
export const castRenewSchema = z.strictObject({ slot: z.number().int().min(1) })
/** Com que PV ficar quando a ficha traz dois: o escrito nela ou o que já está na mesa. */
export const castLifeSchema = z.strictObject({ use: z.enum(["written", "current"]) })
export type CastLifeInput = z.infer<typeof castLifeSchema>
export const castSuggestionSchema = z.strictObject({ accept: z.boolean() })
/** `live`: o mestre viu que a cena está na mesa e que os tokens visíveis aparecem para o grupo na hora (DND-159). */
export const castPlaceSchema = z.strictObject({ sceneId: objectId, live: z.boolean().default(false), items: seenItems("Escolha quem levar à cena.", `Leve até ${L.batch} participantes por vez.`) })
export type CastPlaceInput = z.infer<typeof castPlaceSchema>

/* ------------------------------------------------------------------ o que a IA devolve */

const LISTS = ["sensesAndLanguages", "traits", "actions", "bonusActions", "reactions", "legendaryActions", "lairActions", "regionalEffects"] as const
const HIT = /^\d+(?:d(?:4|6|8|10|12|20|100)(?:\s*[+-]\s*\d+)?)?(?:\s+.*)?$/i
/** Texto puro: marcação vinda da IA nunca chega à ficha. */
function plain(value: unknown): unknown {
    if (typeof value === "string") return value.replace(/<[^>]*>/g, "").trim()
    if (Array.isArray(value)) return value.map(plain)
    if (!value || typeof value !== "object") return value
    return Object.fromEntries(Object.entries(value).flatMap(([key, item]) => (item === null ? [] : [[key, plain(item)]])))
}
/** "27 (5d8 + 5)", como nos livros: o app calcula só com os dados; o número escrito serve para conferir a conta. */
const LIFE = /^\s*(\d+)\s*\(([^()]*\d\s*d\s*\d[^()]*)\)\s*$/i
const lifeOf = (input: unknown) => {
    const formula = (input as { sheet?: { hitPointsFormula?: unknown } } | null)?.sheet?.hitPointsFormula
    return typeof formula === "string" ? LIFE.exec(formula) : null
}
/** O que não estraga a ficha é só descartado: um dano em formato estranho continua escrito na descrição. */
function tidy(input: unknown): unknown {
    const sheet = plain(input)
    if (!sheet || typeof sheet !== "object") return sheet
    const out: Record<string, unknown> = { ...(sheet as Record<string, unknown>) }
    for (const key of LISTS) {
        if (!Array.isArray(out[key])) continue
        out[key] = (out[key] as unknown[]).flatMap((row) => {
            if (!row || typeof row !== "object") return []
            const { hitRoll, ...rest } = row as Record<string, unknown>
            const item = { ...rest, ...(typeof hitRoll === "string" && HIT.test(hitRoll) ? { hitRoll } : {}) }
            return npcParamSchema.safeParse(item).success ? [item] : []
        })
    }
    const life = lifeOf({ sheet: out })
    if (life) out.hitPointsFormula = life[2]!.trim()
    return { ...out, name: "Ficha", source: "Campanha", image: "", status: "active" }
}
/** Sem os números básicos não há ficha: melhor recusar do que preencher com 10. */
const essential = z.looseObject({
    attributes: z.looseObject(Object.fromEntries(["strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma"].map((key) => [key, z.coerce.number().int().min(1).max(30)]))),
    armorClass: z.union([z.number(), z.string().min(1)]),
    hitPointsFormula: z.string().min(1),
    challengeRating: z.string().min(1),
})
const sheetAnswer = z.object({
    /** PV que veio escrito ao lado dos dados. */
    life: z.number().nullable(),
    sheet: essential.transform(tidy).pipe(createMonsterSchema),
    origins: z
        .array(z.object({ field: z.string().max(60), label: z.string().max(120).nullish(), from: z.string().max(20), quote: z.string().max(1200) }).nullable().catch(null))
        .max(200)
        .catch([])
        .default([])
        .transform((rows) => rows.flatMap((row) => row ?? [])),
})
export const castSheetOutput = z.preprocess((input) => (input && typeof input === "object" ? { ...input, life: Number(lifeOf(input)?.[1] ?? NaN) || null } : input), sheetAnswer)
export type CastSheetOutput = z.infer<typeof castSheetOutput>

/** A correção só devolve a fórmula de PV: qualquer outro campo que a IA mande é descartado aqui. */
export const castFixOutput = z.object({ hitPointsFormula: z.string().trim().min(1).max(60) }).transform(({ hitPointsFormula }) => ({ hitPointsFormula: (LIFE.exec(hitPointsFormula)?.[2] ?? hitPointsFormula).trim() }))
