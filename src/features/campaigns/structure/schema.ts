import { z } from "zod"
import { planLevelsSchema } from "../plan/schema"
import { SHEET_KINDS, STRUCTURE_FREEDOMS, STRUCTURE_LIMITS as L } from "./constants"

/** Contratos da estruturação (DND-128): o que a tela envia e o que a IA pode devolver. */

const uuid = z.uuid()
const id = z.string().regex(/^(?:[a-f0-9]{24}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/, "Identificador inválido.")
const long = (max: number) => z.string().trim().max(max, `Use até ${max} caracteres.`)

export const structureStartSchema = z
    .strictObject({
        materials: z.array(uuid).max(L.materials, `Escolha até ${L.materials} materiais.`),
        idea: long(L.idea),
        houseRules: long(L.houseRules),
        freedom: z.enum(STRUCTURE_FREEDOMS),
        levels: planLevelsSchema.nullable(),
        chapters: z.number().int().min(1).max(L.chapters).nullable(),
    })
    .refine((value) => value.materials.length > 0 || value.idea.length > 0, "Escolha um material ou escreva uma ideia.")
    .refine((value) => value.materials.length > 0 || value.freedom !== "faithful", "O modo Fiel precisa de ao menos um material.")
export type StructureStartInput = z.infer<typeof structureStartSchema>

/** Edição do mestre: textos inteiros. O servidor separa o que mudou do que continua sendo da fonte. */
const clause = z.strictObject({ id: uuid, text: long(L.segment).min(1) })
const ids = z.array(id)
export const structureEditSchema = z
    .strictObject({
        title: long(L.title).min(1, "Dê um nome."),
        segments: z.array(long(L.segment).min(1)).max(L.segments),
        levels: planLevelsSchema.nullable(),
        parent: id,
        arcs: ids.max(L.arcs),
        involved: ids.max(L.involved),
        requires: ids.max(L.milestones * 4),
        conditions: z.array(clause).max(L.clauses),
        choices: z.array(clause.extend({ target: id.nullable() })).max(L.clauses),
        consequences: z.array(clause).max(L.clauses),
        motivation: long(1000),
        aliases: z.array(long(80).min(2)).max(L.aliases),
        steps: z.array(long(L.step).min(1)).max(L.steps),
        reward: long(L.reward),
        location: id.nullable(),
        relations: z.array(z.strictObject({ id, label: long(80) })).max(L.relations),
    })
    .partial()
export type StructureEdit = z.infer<typeof structureEditSchema>

export const structureCommandSchema = z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("edit"), id, changes: structureEditSchema }),
    /** Volta ao texto da IA. */
    z.strictObject({ type: z.literal("revert"), id }),
    z.strictObject({ type: z.literal("reject"), ids: z.array(id).min(1).max(500) }),
    z.strictObject({ type: z.literal("reopen"), id }),
    z.strictObject({ type: z.literal("lock"), id, locked: z.boolean() }),
    /** A quem a ficha se refere: um registro da campanha ou `new`. */
    z.strictObject({ type: z.literal("target"), id, target: z.string().regex(/^(?:new|(?:entry|npc|character):[a-f0-9]{24})$/) }),
    /** Dispensa a atualização sugerida de um item aprovado. */
    z.strictObject({ type: z.literal("dismiss-update"), id }),
    z.strictObject({ type: z.literal("swap"), id: z.string().max(80), swapped: z.boolean() }),
])
export type StructureCommand = z.infer<typeof structureCommandSchema>

/** `expected` é a lista que a tela mostrou: se o servidor chegar a outra, nada é aplicado. */
export const structureApproveSchema = z.strictObject({ ids: z.array(id).min(1).max(500), expected: z.array(id).max(500) })
export const structureRedoSchema = z.strictObject({ guidance: long(L.guidance) })
export const structureIdentifySchema = z.strictObject({ text: z.string().max(L.identify, `Selecione até ${L.identify} caracteres.`).refine((value) => value.trim().length > 0, "Não há texto para analisar."), entryId: z.string().regex(/^[a-f0-9]{24}$/).nullable() })

/* ------------------------------------------------------------------ respostas da IA */

/** Campo a mais some; lista longa é cortada; campo obrigatório ausente recusa a resposta inteira. */
const word = (max: number) => z.string().transform((value) => value.replace(/\s+/g, " ").trim().slice(0, max))
const name = (max: number = L.title) => word(max).refine((value) => value.length > 0)
const prose = z.string().transform((value) => value.trim().slice(0, L.segment)).refine((value) => value.length > 0)
const list = <T extends z.ZodType>(item: T, max: number) => z.array(item).transform((rows) => rows.slice(0, max))
const optional = <T extends z.ZodType>(item: T, max: number) => list(item, max).nullish().transform((rows) => rows ?? [])
const codes = (max: number) => optional(z.string(), max)
const segment = z.object({ text: prose, cites: codes(20), invented: z.boolean().nullish().transform(Boolean) })
export type AiSegment = z.infer<typeof segment>
const segments = optional(segment, L.segments)
const level = z.number().int().min(1).max(L.level).nullish().catch(null)

/** As mesmas peças para as respostas da preparação de capítulos (DND-129). */
export const aiShape = { word, name, prose, list, optional, codes, segment, segments }

export const FACT_KINDS = ["npc", "faction", "location", "item", "quest", "event", "theme", "other"] as const
export const readOutput = z.object({
    facts: list(z.object({ kind: z.enum(FACT_KINDS).catch("other"), name: word(L.title).nullish().transform((value) => value ?? ""), text: word(500).refine(Boolean), passage: z.string(), quote: word(L.quote) }), 80),
})
export type ReadOutput = z.infer<typeof readOutput>

const same = z.string().nullish().transform((value) => value ?? null)
export const foundationOutput = z.object({
    story: z.object({ synopsis: segments, premise: segments, context: segments, tone: segments, conflict: segments }),
    endings: optional(z.object({ title: name(), text: segments }), L.endings),
    cast: optional(z.object({ is: same, kind: z.enum(SHEET_KINDS), name: name(), aliases: optional(name(80), L.aliases), role: word(300), facts: codes(30) }), L.cast),
    contradictions: optional(z.object({ topic: name(), reason: word(500), keep: z.string(), drop: z.string() }), L.contradictions),
})
export type FoundationOutput = z.infer<typeof foundationOutput>

/**
 * Texto sem origem própria. A IA às vezes o manda como trecho, ou em pedaços, como manda todos os outros: aqui só a forma é igualada. O texto
 * final, com os limites, sai em `sheetContent`, que sabe se o modo é Fiel.
 */
const piece = z.union([z.string().transform((text) => ({ text, invented: false })), segment.pick({ invented: true }).extend({ text: z.string() })])
export type AiPiece = z.infer<typeof piece>
const pieces = z.union([piece.transform((value) => [value]), z.array(piece)]).nullish().transform((value) => value ?? [])

const sheet = z.object({
    text: segments,
    motivation: segment.nullish().transform((value) => value ?? null),
    location: same,
    relations: optional(z.object({ to: z.string(), label: word(80) }), L.relations),
    steps: z.array(pieces).nullish().transform((value) => value ?? []),
    reward: pieces,
})
export type AiSheet = z.infer<typeof sheet>
export const sheetShape = sheet
export const castOutput = z.object({ sheets: list(sheet.extend({ code: z.string() }), 40) })

const chapter = z.object({ title: name(), text: segments, from: level, to: level, arcs: codes(L.arcs), involved: codes(L.involved) })
export type AiChapter = z.infer<typeof chapter>
export const outlineOutput = z.object({
    arcs: optional(z.object({ is: same, title: name(), text: segments }), L.arcs),
    chapters: list(chapter.extend({ is: same }), L.chapters).refine((rows) => rows.length > 0),
})
export type OutlineOutput = z.infer<typeof outlineOutput>

const milestone = z.object({
    title: name(),
    text: segments,
    involved: codes(L.involved),
    requires: codes(12),
    conditions: optional(segment, L.clauses),
    choices: optional(segment.extend({ to: same }), L.clauses),
    consequences: optional(segment, L.clauses),
})
export type AiMilestone = z.infer<typeof milestone>
export const milestoneShape = milestone
export const milestonesOutput = z.object({ milestones: list(milestone.extend({ is: same, chapter: z.string() }), L.milestones * 4) })
export type MilestonesOutput = z.infer<typeof milestonesOutput>

/** Refazer um item só: a forma de cada tipo. */
const titled = z.object({ title: name(), text: segments })
export const redoOutput = { story: z.object({ text: segments }), ending: titled, arc: titled, chapter, milestone, sheet: sheet.extend({ title: name(), aliases: optional(name(80), L.aliases) }) }

/** Conferência do modo Fiel: os números dos trechos que a fonte sustenta. O que não vier na lista não vale. */
export const supportOutput = z.object({ supported: z.array(z.coerce.number().int()) })

export const identifyOutput = z.object({
    mentions: list(z.object({ text: word(L.title).refine((value) => value.length > 1), kind: z.enum([...SHEET_KINDS, "catalog"]), code: same, name: word(L.title).nullish().transform((value) => value ?? "") }), 60),
    relations: optional(z.object({ to: z.string(), label: word(80) }), L.relations),
})
export type IdentifyOutput = z.infer<typeof identifyOutput>
