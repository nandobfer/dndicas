import { z } from "zod"
import { aiShape } from "../structure/schema"
import { HISTORY_CHOICES, HISTORY_ENTITIES, HISTORY_LIMITS as L } from "./constants"

/* ------------------------------------------------------------------ pedidos do mestre */

const ids = (id: z.ZodType<string>, max: number) => z.array(id).max(max).default([]).transform((list) => [...new Set(list)])
const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "Identificador inválido.").toLowerCase()
const itemId = z.uuid()

export const historyStartSchema = z
    .strictObject({
        materials: ids(objectId.or(z.uuid()), L.materials),
        journal: z.boolean().default(false),
        plays: ids(z.uuid(), L.sessions),
        analyses: ids(z.uuid(), L.sessions),
        notes: ids(objectId, L.notes),
    })
    .refine((value) => value.journal || value.materials.length + value.plays.length + value.analyses.length + value.notes.length > 0, "Escolha ao menos uma fonte.")
export type HistoryStartInput = z.infer<typeof historyStartSchema>

const line = (text: string) => text.replace(/\s+/g, " ").trim()
const title = z.string().transform(line).pipe(z.string().min(1, "Dê um título.").max(L.title, `Use até ${L.title} caracteres no título.`))
const text = z.string().trim().max(L.text, `Use até ${L.text} caracteres.`)
/** Só o que aquele tipo de item deixa mudar é aceito pelo servidor. */
export const historyEditSchema = z
    .strictObject({
        title,
        text,
        /** Como o mestre escreveria: "12/03/2024", "verão de 2024" ou vazio. */
        date: z.string().transform(line).pipe(z.string().max(L.when)),
        session: itemId.nullable(),
        involved: ids(itemId, L.involved),
        node: z.uuid().nullable(),
        entity: z.enum(HISTORY_ENTITIES),
        loose: z.array(z.string().trim().min(1).max(L.reason)).max(L.pending),
        chapters: z.array(z.strictObject({ title, text })).max(L.chapters),
        next: z.strictObject({ title, text }),
    })
    .partial()
export type HistoryEdit = z.infer<typeof historyEditSchema>

const seen = z.strictObject({ id: itemId, revision: z.number().int().min(1) })
const target = z.string().regex(/^(?:new|(?:entry|npc|character):[a-f0-9]{24}|item:[0-9a-f-]{36})$/, "Escolha inválida.")
export const historyCommandSchema = z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("edit"), item: seen, changes: historyEditSchema }),
    /** Volta ao que foi proposto. */
    z.strictObject({ type: z.literal("reset"), item: seen }),
    z.strictObject({ type: z.literal("target"), item: seen, target }),
    z.strictObject({ type: z.literal("choose"), item: seen, choice: z.enum(HISTORY_CHOICES) }),
    /** A sessão passa a vir logo depois de `after`; `null`: é a primeira. */
    z.strictObject({ type: z.literal("move"), item: seen, after: itemId.nullable() }),
    z.strictObject({ type: z.literal("status"), items: z.array(seen).min(1).max(L.batch), status: z.enum(["pending", "later", "rejected"]) }),
    /** Fica com o que foi aprovado e dispensa a atualização sugerida. */
    z.strictObject({ type: z.literal("dismiss"), item: seen }),
])
export type HistoryCommand = z.infer<typeof historyCommandSchema>

export const historyApproveSchema = z.strictObject({
    items: z.array(seen).min(1).max(L.batch),
    /** Entra como "Não confirmado:" e não marca nada como acontecido. */
    uncertain: z.boolean().default(false),
    /** Entradas que os jogadores já leem e em que o texto novo pode aparecer para eles. */
    share: ids(objectId, L.batch),
    /** O que o mestre viu ao confirmar: o que mudou desde então não é gravado por cima. */
    seen: z.strictObject({ entries: z.record(objectId, z.number().int().min(1)).default({}), plan: z.number().int().min(0), state: z.number().int().min(0) }),
    /** Trechos de várias fontes de uma vez: só o que tem fonte e não tem conflito entra. */
    batch: z.boolean().default(false),
})
export type HistoryApproveInput = z.infer<typeof historyApproveSchema>
export const historyWithdrawSchema = z.union([z.strictObject({ item: seen }), z.strictObject({ batch: z.uuid() })])

/* ------------------------------------------------------------------ respostas da IA */

const { word, prose, list, optional, codes } = aiShape
const code = z.string().nullish().transform((value) => value?.trim().toUpperCase() || null)
const loose = (max: number) => word(max).nullish().transform((value) => value ?? "")

export const HISTORY_FACTS = ["event", ...HISTORY_ENTITIES, "state", "loose", "other"] as const
export const readOutput = z.object({
    facts: list(z.object({ kind: z.enum(HISTORY_FACTS).catch("other"), name: loose(L.title), text: word(500).refine(Boolean), passage: z.string(), quote: loose(L.quote), when: loose(L.when) }), 80),
})

const side = z.object({ text: prose, facts: codes(L.sources) })
export const outlineOutput = z.object({
    sessions: list(z.object({ is: code, title: loose(L.title), summary: loose(1000), facts: codes(400), date: code }), L.sessions),
    contradictions: optional(z.object({ topic: word(L.title), reason: loose(L.reason), a: side, b: side }), 40),
    point: z.object({ title: loose(L.title), text: prose, facts: codes(L.sources), loose: optional(z.object({ text: word(L.reason).refine(Boolean), facts: codes(L.sources) }), L.pending) }).nullish().catch(null),
})
export type OutlineOutput = z.infer<typeof outlineOutput>

export const eventsOutput = z.object({
    events: list(z.object({ session: z.string(), is: code, title: word(L.title).refine(Boolean), text: loose(L.text), facts: codes(L.sources), involved: optional(word(L.title), L.involved), deduced: z.boolean().nullish().transform(Boolean) }), 200),
})
export type EventsOutput = z.infer<typeof eventsOutput>

export const identitiesOutput = z.object({
    names: list(z.object({ code: z.string(), kind: z.enum(HISTORY_ENTITIES).nullish().catch(null), is: code, same: code, text: loose(L.text), facts: codes(L.sources), reason: loose(L.reason) }), 200),
})
export type IdentitiesOutput = z.infer<typeof identitiesOutput>

export const relateOutput = z.object({
    links: list(z.object({ item: z.string(), node: code, reason: loose(L.reason), facts: codes(L.sources) }), 400),
    current: code,
})
export type RelateOutput = z.infer<typeof relateOutput>

const part = z.object({ title: word(L.title).refine(Boolean), text: prose })
export const futureOutput = z.object({ chapters: optional(part, L.chapters), next: part.nullish(), changes: loose(L.text) })
