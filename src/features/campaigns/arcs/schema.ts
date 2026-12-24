import { z } from "zod"
import { isDate, type StoryCalendar } from "./calendar"
import { ARC_LIMITS as L, ARC_OUTCOMES, CERTAINTIES, HOURS_IN_DAY, SPAN_KINDS } from "./constants"

/** Contratos de arcos, tempo e relógios (DND-141). */
const id = z.uuid()
const objectId = z.string().regex(/^[a-f0-9]{24}$/)
const title = z.string().trim().min(1, "Dê um nome.").max(L.title)
const text = z.string().trim().max(L.text)
const note = z.string().trim().max(L.note)
const name = z.string().trim().min(1, "Dê um nome.").max(L.name)
/** Uma hora da história: pode ser antes do começo da campanha. */
const moment = z.number().int().min(-L.hours).max(L.hours)
const duration = z.number().int().min(1, "Informe quanto tempo passou.").max(L.hours)

const cycle = z.number().int().min(2).max(10_000)
export const calendarSchema = z
    .strictObject({
        name,
        era: z.string().trim().max(L.name),
        periods: z.array(z.strictObject({ name, days: z.number().int().min(1).max(L.periodDays), loose: z.boolean() })).min(1).max(L.periods),
        weekdays: z.array(name).max(L.weekdays),
        leap: z.strictObject({ every: cycle, except: cycle.nullable(), unless: cycle.nullable(), period: z.number().int().min(0) }).nullable(),
        start: z.strictObject({ year: z.number().int().min(-L.year).max(L.year), period: z.number().int().min(0), day: z.number().int().min(1), hour: z.number().int().min(0).max(HOURS_IN_DAY - 1), weekday: z.number().int().min(0) }),
    })
    .superRefine((value, ctx) => {
        const calendar: StoryCalendar = value
        if (value.leap && !value.periods[value.leap.period]) ctx.addIssue({ code: "custom", path: ["leap", "period"], message: "Escolha o mês que ganha o dia a mais." })
        else if (!isDate(calendar, value.start)) ctx.addIssue({ code: "custom", path: ["start", "day"], message: "A data inicial não existe neste calendário." })
        if (value.weekdays.length ? value.start.weekday >= value.weekdays.length : value.start.weekday !== 0) ctx.addIssue({ code: "custom", path: ["start", "weekday"], message: "Escolha o dia da semana da data inicial." })
    })

export const spanSchema = z.strictObject({
    kind: z.enum(SPAN_KINDS),
    title: z.string().trim().max(L.title),
    /** Nulo: passou um tempo, e ninguém disse quanto. */
    hours: duration.nullable(),
    certainty: z.enum(CERTAINTIES),
    note,
    playId: id.nullable(),
    entryId: objectId.nullable(),
    routeId: objectId.nullable(),
})

export const storyDateSchema = z
    .strictObject({ title, start: moment.nullable(), end: moment.nullable(), certainty: z.enum(CERTAINTIES), note, entryId: objectId.nullable(), nodeId: id.nullable() })
    .refine((value) => (value.certainty === "unknown") === (value.start === null), { path: ["start"], message: "Informe a data ou marque que ela é desconhecida." })
    .refine((value) => value.end === null || (value.start !== null && value.end >= value.start), { path: ["end"], message: "O fim precisa vir depois do começo." })

const step = z.number().int().min(-L.segments).max(L.segments).refine((value) => value !== 0, "Escolha quantos segmentos ele anda.")
export const triggerSchema = z.discriminatedUnion("kind", [
    z.strictObject({ id, kind: z.literal("time"), every: duration, step }),
    z.strictObject({ id, kind: z.literal("fact"), text: z.string().trim().min(1, "Descreva o fato.").max(L.note), step }),
    z.strictObject({ id, kind: z.literal("clock"), clockId: id, step }),
])
export const clockSchema = z.strictObject({
    arcId: id.nullable(),
    title,
    note,
    segments: z.number().int().min(L.segmentsMin).max(L.segments),
    effect: text,
    deadline: moment.nullable(),
    triggers: z.array(triggerSchema).max(L.triggers),
})

/** A entrada que conta a mudança no diário. Nasce "Só mestre". */
const journalEntry = z.strictObject({ title, body: text })
/** Chave de uma proposta: `<origem>:…`. O servidor confere se ela ainda existe. */
const key = z.string().min(1).max(200)
/** O que o mestre viu ao decidir (`ProposalDto.version`). */
const seen = { key, version: z.string().min(1).max(64) }
export const reviewSchema = z.discriminatedUnion("action", [
    z.strictObject({ action: z.literal("accept"), proposals: z.array(z.strictObject(seen)).min(1).max(L.review) }),
    z.strictObject({
        action: z.literal("edit"),
        ...seen,
        delta: step.optional(),
        /** O tempo de uma sessão corrigido pelo mestre. */
        hours: duration.optional(),
        note: note.optional(),
        entry: journalEntry.optional(),
        /** Marco do arco que isto alcança. */
        stepId: id.optional(),
    }),
    z.strictObject({ action: z.literal("dismiss"), ...seen }),
    z.strictObject({ action: z.literal("postpone"), ...seen, hours: duration }),
    z.strictObject({ action: z.literal("undo"), moveId: id }),
])
/** Mover à mão, por algo que o sistema não viu. */
export const manualMoveSchema = z.strictObject({ clockId: id, delta: step, note, factId: objectId.nullable(), entry: journalEntry.optional() })
export const arcStepSchema = z.strictObject({ arcId: id, stepId: id, reached: z.boolean(), factId: objectId.nullable() })
export const arcOutcomeSchema = z.strictObject({ arcId: id, outcome: z.enum(ARC_OUTCOMES).nullable(), note, entryId: objectId.nullable() })
export const arcsAutoSchema = z.strictObject({ auto: z.boolean() })
export const ideasSchema = z.strictObject({ arcId: id })
/** Aceitar grava a ideia no plano; aqui ela só sai da lista. */
export const ideaDropSchema = z.strictObject({ arcId: id, ideaId: id })

export type SpanInput = z.output<typeof spanSchema>
export type StoryDateInput = z.output<typeof storyDateSchema>
export type TriggerInput = z.output<typeof triggerSchema>
export type ClockInput = z.output<typeof clockSchema>
export type ReviewInput = z.output<typeof reviewSchema>
export type ManualMoveInput = z.output<typeof manualMoveSchema>
export type ArcStepInput = z.output<typeof arcStepSchema>
export type ArcOutcomeInput = z.output<typeof arcOutcomeSchema>
