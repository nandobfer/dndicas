import { z } from "zod"
import { nameKey } from "./aliases"
import { hasHiddenMarker } from "./blocks"
import { journalDetailsSchema } from "./details"
import { RELATION_TYPES, relationKey, relationOf } from "./relations"
import { JOURNAL_CATALOG_KINDS, JOURNAL_ENTRY_KINDS, JOURNAL_BEING_STATUSES, JOURNAL_LIMITS as L, JOURNAL_QUEST_STATUSES, JOURNAL_VISIBILITY_MODES, catalogKindOf, statusesOf } from "./constants"

/** Sempre em minúsculas, como o banco devolve: ids são comparados como texto. */
const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "Identificador inválido.").toLowerCase()
const uuidLike = z.string().min(1).max(80)
const text = (max: number) => z.string().trim().max(max, `Use até ${max} caracteres.`)
/** Notas e situação atual não têm publicação que retire os blocos do mestre: eles só existem nas entradas (DND-125). */
const plainText = (max: number) => text(max).refine((value) => !hasHiddenMarker(value), "Blocos privados e reveláveis só funcionam nas entradas do diário.")

export const journalVisibilitySchema = z.strictObject({
    mode: z.enum(JOURNAL_VISIBILITY_MODES),
    memberIds: z.array(objectId).max(L.members).default([]),
})

const sourceAt = z.number().int().nonnegative().nullable().default(null)
export const journalSourceSchema = z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("recording"), recordingId: uuidLike, at: sourceAt, lineId: uuidLike.nullable().default(null) }),
    z.strictObject({ kind: z.literal("play"), playId: uuidLike, at: sourceAt, lineId: z.null().default(null) }),
])

/** Identidade escolhida por quem cria: repetir o pedido não duplica a relação. */
export const relationIdSchema = z.string().regex(/^[a-z0-9-]{8,64}$/i, "Identificador inválido.").toLowerCase()
export const relationFields = {
    label: text(L.relationLabel).default(""),
    type: z.enum(RELATION_TYPES).nullish(),
    mutual: z.boolean().nullish(),
    context: text(L.relationContext).nullish(),
    doubtful: z.boolean().nullish(),
    hidden: z.boolean().nullish(),
    since: journalSourceSchema.nullish(),
    until: journalSourceSchema.nullish(),
}
const journalRelationSchema = z.strictObject({ entryId: objectId, id: relationIdSchema.nullish(), ...relationFields }).transform(relationOf)

export const journalEntryInputSchema = z
    .strictObject({
        kind: z.enum(JOURNAL_ENTRY_KINDS),
        status: z.enum([...JOURNAL_QUEST_STATUSES, ...JOURNAL_BEING_STATUSES]).nullable().default(null),
        title: text(L.title).min(1, "Dê um título à entrada."),
        body: text(L.body).default(""),
        tags: z.array(text(L.tag).min(1)).max(L.tags).default([]),
        aliases: z.array(z.strictObject({ name: text(L.alias).min(2, "Use ao menos 2 caracteres no apelido."), secret: z.boolean().default(true) })).max(L.aliases).default([]),
        relations: z.array(journalRelationSchema).max(L.relations, `Cada registro aceita até ${L.relations} relações.`).default([]),
        attachments: z.array(objectId).max(L.attachments).default([]),
        subject: z.strictObject({ kind: z.enum(["character", "npc"]), id: objectId }).nullable().default(null),
        catalog: z.strictObject({ kind: z.enum(JOURNAL_CATALOG_KINDS), id: objectId }).nullable().default(null),
        sources: z.array(journalSourceSchema).max(L.sources).default([]),
        timeline: z.strictObject({ order: z.number().int().min(-1_000_000).max(1_000_000), label: text(L.timelineLabel).default("") }).nullable().default(null),
        details: journalDetailsSchema.nullable().default(null),
        visibility: journalVisibilitySchema.default({ mode: "master", memberIds: [] }),
        /** Já aconteceu na história. Ausente: a entrada nova nasce desmarcada e a que existe fica como está. */
        happened: z.boolean().optional(),
    })
    .superRefine((value, ctx) => {
        if (value.status && !statusesOf(value.kind).includes(value.status)) ctx.addIssue({ code: "custom", path: ["status"], message: "Situação inválida para este tipo." })
        if (value.catalog && catalogKindOf(value.kind) !== value.catalog.kind) ctx.addIssue({ code: "custom", path: ["catalog"], message: "Esta origem no catálogo não combina com o tipo." })
        if (value.visibility.mode === "members" && value.visibility.memberIds.length === 0) ctx.addIssue({ code: "custom", path: ["visibility"], message: "Escolha ao menos um destinatário." })
        if (new Set(value.aliases.map((alias) => nameKey(alias.name))).size !== value.aliases.length) ctx.addIssue({ code: "custom", path: ["aliases"], message: "Há apelidos repetidos." })
        if (new Set(value.relations.map(relationKey)).size !== value.relations.length) ctx.addIssue({ code: "custom", path: ["relations"], message: "Há relações repetidas." })
    })
export type JournalEntryInput = z.infer<typeof journalEntryInputSchema>

export const journalHappenedSchema = z.strictObject({ happened: z.boolean() })

export const journalStateInputSchema = z.strictObject({
    scene: plainText(L.stateField).default(""),
    location: plainText(L.stateField).default(""),
    situation: plainText(L.stateField).default(""),
    pendingDecision: plainText(L.stateField).default(""),
})
export type JournalStateInput = z.infer<typeof journalStateInputSchema>

export const journalNoteInputSchema = z.strictObject({
    title: text(L.noteTitle).min(1, "Dê um título à nota."),
    body: plainText(L.noteBody).default(""),
    entryId: objectId.nullable().default(null),
    sharedWithMaster: z.boolean().default(false),
})
export type JournalNoteInput = z.infer<typeof journalNoteInputSchema>

/** Ação do mestre num bloco do texto já salvo: revelar, ocultar de novo ou marcar uma tarefa. */
export const journalBlockSchema = z.discriminatedUnion("action", [
    z.strictObject({ action: z.enum(["reveal", "hide"]), blockId: z.string().regex(/^[a-z0-9]{4,32}$/i, "Bloco inválido.").toLowerCase() }),
    z.strictObject({ action: z.literal("task"), index: z.number().int().min(0).max(2000), checked: z.boolean() }),
])
export type JournalBlockAction = z.infer<typeof journalBlockSchema>

export const journalQuerySchema = z
    .string()
    .trim()
    .min(L.queryMin, `Digite ao menos ${L.queryMin} caracteres para buscar.`)
    .max(L.queryMax, `A busca aceita até ${L.queryMax} caracteres.`)

export const journalObjectId = objectId
