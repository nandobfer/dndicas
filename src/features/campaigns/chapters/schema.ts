import { z } from "zod"
import { PLAN_LIMITS } from "../plan/constants"
import { MILESTONE_BEATS, STRUCTURE_FREEDOMS, STRUCTURE_LIMITS as S } from "../structure/constants"
import { aiShape, mark, milestoneShape, playTimeSchema, sheetShape, structureEditSchema } from "../structure/schema"
import { CAST_KINDS, CHAPTER_LIMITS as L, CHAPTER_PACES } from "./constants"

/** Contratos da preparação de capítulos (DND-129): o que a tela envia e o que a IA pode devolver. */

const uuid = z.uuid()
const entryId = z.string().regex(/^[a-f0-9]{24}$/)
const partId = z.union([uuid, entryId])
const long = (max: number) => z.string().trim().max(max, `Use até ${max} caracteres.`)
const revision = z.number().int().min(0)

const pacing = { minutes: z.number().int().min(L.minutes.min, `Use pelo menos ${L.minutes.min} minutos.`).max(L.minutes.max, `Use até ${L.minutes.max / 60} horas.`).nullable(), pace: z.enum(CHAPTER_PACES) }
export const pacingSchema = z.strictObject(pacing)
/** Só numa one-shot: quantas sessões a aventura inteira tem. */
const sessions = playTimeSchema.shape.sessions.optional()
const scope = z
    .strictObject({ materialId: uuid, /** Versão já escolhida antes. Sem ela, vale a que o plano cita ou a atual. */ version: z.number().int().min(1).optional(), from: z.number().int().min(1), to: z.number().int().min(1) })
    .refine((row) => row.from <= row.to, "A primeira página precisa vir antes da última.")
    .refine((row) => row.to - row.from < L.pages, `Use até ${L.pages} páginas por trecho.`)
export type ScopeInput = z.infer<typeof scope>

export const chapterStartSchema = z
    .strictObject({
        chapters: z
            .array(z.strictObject({ id: uuid, /** Revisão que a tela viu; 0, sem preparação. */ revision, /** Nulo: o que o capítulo cita. */ scopes: z.array(scope).max(L.scopes, `Use até ${L.scopes} trechos por capítulo.`).nullable() }))
            .min(1, "Escolha um capítulo.")
            .max(L.batch, `Prepare até ${L.batch} capítulos por vez.`),
        ...pacing,
        sessions,
        freedom: z.enum(STRUCTURE_FREEDOMS),
        guidance: long(L.guidance),
    })
    .refine((value) => new Set(value.chapters.map((chapter) => chapter.id)).size === value.chapters.length, "Há capítulos repetidos.")
export type ChapterStartInput = z.infer<typeof chapterStartSchema>

const way = z.strictObject({ id: uuid, text: long(PLAN_LIMITS.way).min(1), entry: entryId.nullable() })
export const partEditSchema = structureEditSchema
    .pick({ title: true, segments: true, involved: true, requires: true, conditions: true, choices: true, consequences: true, motivation: true, aliases: true, steps: true, reward: true, location: true, relations: true })
    .extend({
        parent: uuid.nullable(),
        ways: z.array(way).max(PLAN_LIMITS.ways),
        entry: entryId.nullable(),
        minutes: z.number().int().min(5).max(L.minutes.max).nullable(),
        required: z.boolean(),
        scope: z.enum(["main", "side"]).nullable(),
        participants: z.array(entryId).max(S.involved),
    })
    .partial()
export type PartEdit = z.infer<typeof partEditSchema>

export const chapterCommandSchema = z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("edit"), id: partId, changes: partEditSchema }),
    z.strictObject({ type: z.literal("revert"), id: partId }),
    z.strictObject({ type: z.literal("reject"), ids: z.array(partId).min(1).max(200) }),
    /** Volta à proposta o que foi recusado, ou o que o mestre tirou do plano. */
    z.strictObject({ type: z.literal("reopen"), id: partId }),
    z.strictObject({ type: z.literal("lock"), id: partId, locked: z.boolean() }),
    z.strictObject({ type: z.literal("target"), id: partId, target: z.string().regex(/^(?:new|(?:entry|npc|character):[a-f0-9]{24})$/) }),
    /** Levar, ou não, a versão nova de algo já aplicado. */
    z.strictObject({ type: z.literal("take"), id: partId, take: z.boolean() }),
    z.strictObject({ type: z.literal("choose"), option: uuid }),
    /** Trocar só o ritmo vai sem `minutes` e `sessions`: o que não vem fica como está na preparação e não confirma tempo nenhum. */
    z.strictObject({ type: z.literal("pacing"), ...pacing, minutes: pacing.minutes.optional(), sessions }),
    z.strictObject({ type: z.literal("session-merge"), id: uuid }),
    z.strictObject({ type: z.literal("session-split"), id: uuid, at: z.number().int().min(1).max(PLAN_LIMITS.covers) }),
    z.strictObject({ type: z.literal("session-move"), id: uuid, index: z.number().int().min(0).max(PLAN_LIMITS.covers) }),
    z.strictObject({ type: z.literal("session-edit"), id: uuid, title: long(PLAN_LIMITS.title).min(1, "Dê um nome."), summary: long(PLAN_LIMITS.text) }),
])
export type ChapterCommand = z.infer<typeof chapterCommandSchema>

export const chapterRedoSchema = z.strictObject({ guidance: long(L.guidance) })
/** `expected` é a lista que a tela mostrou: se o servidor chegar a outra, nada é aplicado. */
export const chapterApplySchema = z.strictObject({ planRevision: revision, expected: z.array(z.string().max(80)).max(500) })

/* ------------------------------------------------------------------ respostas da IA */

const { word, name, every, cites, segment, segments } = aiShape
const same = z.string().nullish().transform((value) => value ?? null)
const block = z.object({ is: same, title: name(), text: segments })
/** Nada é cortado aqui (DND-161): o que passar do que o plano aceita continua em outro bloco. */
const ways = every(segment.extend({ via: same }))
export type AiWay = z.infer<typeof ways>[number]

/** A continuação pode não trazer situação nenhuma; a primeira resposta, não. */
export const situationsMoreOutput = z.object({
    opening: segments,
    goals: every(block),
    conflicts: every(block),
    situations: every(block.extend({ ways, after: every(z.string()) })),
    revelations: every(block.extend({ ways })),
    cast: every(z.object({ is: same, kind: z.enum(CAST_KINDS), name: name(), aliases: every(name(80)), role: word(S.segment), facts: cites })),
})
export const situationsOutput = situationsMoreOutput.refine((value) => value.situations.length > 0)
export type SituationsOutput = z.infer<typeof situationsOutput>
export const waysOutput = z.object({ revelations: z.array(z.object({ code: z.string(), ways })) })

const sheet = sheetShape.extend({ scope: z.enum(["main", "side"]).nullish().catch(null).transform((value) => value ?? null), participants: every(z.string()) })
export type AiCastSheet = z.infer<typeof sheet>
export const chapterCastOutput = z.object({ sheets: every(sheet.extend({ code: z.string() })), roles: every(z.object({ code: z.string(), text: segments })) })

const milestone = milestoneShape.extend({ situation: same })
export type AiRouteMilestone = z.infer<typeof milestone>
export const routesOutput = z.object({
    milestones: every(milestone.extend({ is: same })),
    success: segments,
    failure: segments,
    future: segments,
    impacts: every(z.object({ chapter: z.string(), reason: word(S.segment).refine(Boolean) })),
})

export const minutesOutput = z.object({ units: z.array(z.object({ code: z.string(), minutes: z.coerce.number().transform((value) => Math.min(360, Math.max(5, Math.round(value)))), stop: z.coerce.number().int().min(0).max(3).catch(1) })) })
export const namesOutput = z.object({ sessions: z.array(z.object({ code: z.string(), title: name(), summary: word(1200).nullish().transform((value) => value ?? "") })) })

export const partRedoOutput = { block: z.object({ title: name(), text: segments, ways }), milestone, cast: sheet.extend({ title: name(), aliases: every(name(80)) }) }

/* One-shot (DND-169): o que só ela traz é opcional nas formas comuns, para a geração ler as duas do mesmo jeito. */

export type ChapterSituations = SituationsOutput & { together?: SituationsOutput["opening"]; spotlights?: SituationsOutput["goals"] }
type UnitMinutes = z.infer<typeof minutesOutput>["units"][number]
export interface ChapterShapes {
    situations: z.ZodType<ChapterSituations>
    situationsMore: z.ZodType<ChapterSituations>
    routes: z.ZodType<z.infer<typeof routesOutput> & { partial?: SituationsOutput["opening"] }>
    minutes: z.ZodType<{ units: (UnitMinutes & { required?: boolean; beat?: (typeof MILESTONE_BEATS)[number] | null })[] }>
}
export const CAMPAIGN_CHAPTER: ChapterShapes = { situations: situationsOutput, situationsMore: situationsMoreOutput, routes: routesOutput, minutes: minutesOutput }
const shotSituations = situationsMoreOutput.extend({ together: segments, spotlights: every(block) })
export const ONE_SHOT_CHAPTER: ChapterShapes = {
    situations: shotSituations.refine((value) => value.situations.length > 0),
    situationsMore: shotSituations,
    routes: routesOutput.extend({ partial: segments }),
    minutes: z.object({ units: z.array(minutesOutput.shape.units.element.extend({ required: z.boolean().nullish().catch(null).transform((value) => value ?? true), beat: mark(MILESTONE_BEATS) })) }),
}
