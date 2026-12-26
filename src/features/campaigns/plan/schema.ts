import { z } from "zod"
import { ARC_KINDS } from "../arcs/constants"
import { ENDING_OUTCOMES, PLAN_KINDS, PLAN_LIMITS as L, PLAN_SECTIONS, PLAN_STATUSES, SESSION_SIZES } from "./constants"

/** Contratos do plano (DND-126). O conteúdo gravado tem exatamente esta forma: `applyPlan` parte dele e devolve outro igual. */

const planId = z.uuid()
const objectId = z.string().regex(/^[a-f0-9]{24}$/)
const title = z.string().trim().min(1).max(L.title)
const text = z.string().trim().max(L.text)
const entries = z.array(objectId).max(L.involved)

export const planRequirementSchema = z.strictObject({ mode: z.enum(["all", "any"]), nodeIds: z.array(planId).min(1).max(L.requires) })
const clause = z.strictObject({ id: planId, text: text.min(1), entryIds: entries })
const choice = z.strictObject({ ...clause.shape, targetId: planId.nullable() })
export const planMilestoneSchema = z.strictObject({ conditions: z.array(clause).max(L.clauses), choices: z.array(choice).max(L.clauses), consequences: z.array(clause).max(L.clauses) })

const level = z.number().int().min(1).max(L.level)
export const planLevelsSchema = z.strictObject({ from: level, to: level }).refine((levels) => levels.from <= levels.to, "O nível inicial precisa vir antes do final.")

const storyText = z.string().trim().max(L.story)
/** Do que a campanha trata (DND-128). Texto em Markdown, com os links do diário. */
export const planStorySchema = z.strictObject({
    synopsis: storyText,
    premise: storyText,
    context: storyText,
    tone: storyText,
    conflict: storyText,
    endings: z.array(z.strictObject({ id: planId, title, text: storyText, outcome: z.enum(ENDING_OUTCOMES).optional() })).max(L.endings),
})

const way = z.strictObject({ id: planId, text: z.string().trim().min(1).max(L.way), entryId: objectId.nullable() })
/** Bloco de um capítulo preparado (DND-129). Texto em Markdown, com os links do diário. */
export const planBlockSchema = z.strictObject({
    id: planId,
    section: z.enum(PLAN_SECTIONS),
    title: z.string().trim().max(L.title),
    text: z.string().trim().max(L.block),
    /** De quem ou do que o bloco fala: o papel de um NPC, a pista de uma descoberta. */
    entryId: objectId.nullable(),
    /** Abordagens de uma situação ou formas de chegar a uma descoberta. */
    ways: z.array(way).max(L.ways),
    /** Situações deste capítulo que vêm antes desta. Uma que saiu do capítulo é ignorada. */
    requires: z.array(planId).max(L.blocks),
})
const minutes = z.number().int().min(1).max(L.minutes)
/** O que uma sessão sugerida prevê. `covers` aponta, em ordem, para situações do capítulo e marcos da sessão. */
export const planSessionSchema = z.strictObject({
    minutes: minutes.nullable(),
    size: z.enum(SESSION_SIZES).nullable(),
    /** `required`: só na one-shot (DND-169). Falso é "se der tempo". */
    covers: z.array(z.strictObject({ id: planId, minutes: minutes.nullable(), required: z.boolean().optional() })).max(L.covers),
})

const fields = {
    title,
    summary: text,
    status: z.enum(PLAN_STATUSES),
    arcIds: z.array(planId).max(L.arcs),
    involved: entries,
    sceneId: objectId.nullable(),
    imageId: objectId.nullable(),
    /** Entrada do diário em que isto aconteceu. */
    entryId: objectId.nullable(),
    requires: z.array(planRequirementSchema).max(L.groups),
    milestone: planMilestoneSchema.nullable(),
    /** Níveis dos personagens: só nos capítulos. */
    levels: planLevelsSchema.nullable(),
    /** Capítulo preparado: só nos capítulos. */
    brief: z.array(planBlockSchema).max(L.blocks),
    /** Estimativa e o que a sessão prevê: só nas sessões. */
    session: planSessionSchema.nullable(),
}
export const planChangesSchema = z.strictObject(fields).partial()

const place = { parentId: planId.nullable(), index: z.number().int().min(0).max(L.nodes).nullable() }
const path = z.strictObject({ id: planId, from: planId, to: planId, label: z.string().trim().max(L.label) })
/** O que precisa acontecer no arco, mesmo fora de cena. Alcançado quando o item ou a entrada ligada está marcada como acontecida. */
const step = z.strictObject({ id: planId, title, conditions: text, nodeId: planId.nullable(), entryId: objectId.nullable() })
/** O que veio com a DND-141 é opcional: um arco de antes, e a aba que ainda não os conhece, continuam valendo. */
const arc = z.strictObject({
    id: planId,
    title,
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    summary: text,
    kind: z.enum(ARC_KINDS).optional(),
    /** De quem é o arco: personagem, NPC ou facção do diário. */
    ownerEntryId: objectId.nullable().optional(),
    motivation: text.optional(),
    /** O que acontece se ninguém intervier. */
    stakes: text.optional(),
    background: text.optional(),
    involved: entries.optional(),
    opportunities: z.array(z.strictObject({ id: planId, text: text.min(1) })).max(L.opportunities).optional(),
    steps: z.array(step).max(L.steps).optional(),
})

export const planCommandSchema = z.discriminatedUnion("type", [
    /** `index` nulo põe no fim. */
    z.strictObject({ type: z.literal("add"), id: planId, kind: z.enum(PLAN_KINDS), ...place, changes: planChangesSchema.extend({ title }) }),
    z.strictObject({ type: z.literal("update"), id: planId, changes: planChangesSchema }),
    z.strictObject({ type: z.literal("move"), id: planId, ...place }),
    /** `into`: a sessão que passa a ser também esta, quando as duas são unidas. */
    z.strictObject({ type: z.literal("remove"), id: planId, into: planId.optional() }),
    /** Com o `id` de um caminho que já existe, muda as pontas e o rótulo dele. */
    z.strictObject({ type: z.literal("connect"), path }),
    z.strictObject({ type: z.literal("disconnect"), id: planId }),
    z.strictObject({ type: z.literal("arc-add"), arc }),
    z.strictObject({ type: z.literal("arc-update"), arc }),
    z.strictObject({ type: z.literal("arc-remove"), id: planId }),
    z.strictObject({ type: z.literal("set-current"), id: planId.nullable() }),
    z.strictObject({ type: z.literal("set-story"), story: planStorySchema.nullable() }),
])
export const planCommandsSchema = z.strictObject({ commands: z.array(planCommandSchema).min(1).max(L.commands) })

export const planVersionSchema = z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("original") }),
    z.strictObject({ kind: z.literal("manual"), name: z.string().trim().min(1).max(L.versionName) }),
])

export type PlanRequirement = z.infer<typeof planRequirementSchema>
export type PlanClause = z.infer<typeof clause>
export type PlanChoice = z.infer<typeof choice>
export type PlanMilestone = z.infer<typeof planMilestoneSchema>
export type PlanLevels = z.infer<typeof planLevelsSchema>
export type PlanWay = z.infer<typeof way>
export type PlanBlock = z.infer<typeof planBlockSchema>
export type PlanSession = z.infer<typeof planSessionSchema>
export type PlanStory = z.infer<typeof planStorySchema>
export type PlanChanges = z.infer<typeof planChangesSchema>
export type PlanCommand = z.infer<typeof planCommandSchema>
export type PlanVersionInput = z.infer<typeof planVersionSchema>
export type PlanPath = z.infer<typeof path>
export type PlanArc = z.infer<typeof arc>
export type PlanArcStep = z.infer<typeof step>
