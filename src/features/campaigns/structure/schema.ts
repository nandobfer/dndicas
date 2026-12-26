import { z } from "zod"
import { campaignDefaultsSchema } from "../format/schema"
import { ENDING_OUTCOMES, PLAN_LIMITS } from "../plan/constants"
import { planLevelsSchema } from "../plan/schema"
import { AI_CUT_KINDS, MILESTONE_BEATS, SHEET_KINDS, STRUCTURE_FREEDOMS, STRUCTURE_LIMITS as L } from "./constants"

/** Contratos da estruturação (DND-128): o que a tela envia e o que a IA pode devolver. */

const uuid = z.uuid()
const id = z.string().regex(/^(?:[a-f0-9]{24}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/, "Identificador inválido.")
const long = (max: number) => z.string().trim().max(max, `Use até ${max} caracteres.`)

export const playTimeSchema = campaignDefaultsSchema.pick({ sessions: true, minutes: true })
export const structureStartSchema = z
    .strictObject({
        materials: z.array(uuid).max(L.materials, `Escolha até ${L.materials} materiais.`),
        idea: long(L.idea),
        houseRules: long(L.houseRules),
        freedom: z.enum(STRUCTURE_FREEDOMS),
        levels: planLevelsSchema.nullable(),
        chapters: z.number().int().min(1).max(L.chapters).nullable(),
        /** Só numa one-shot: o tempo que o mestre confirmou ao começar. */
        time: playTimeSchema.optional(),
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
        requires: ids.max(30),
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
    z.strictObject({ type: z.literal("reject"), ids: z.array(id).min(1).max(L.batch) }),
    z.strictObject({ type: z.literal("reopen"), id }),
    z.strictObject({ type: z.literal("lock"), id, locked: z.boolean() }),
    /** A quem a ficha se refere: um registro da campanha ou `new`. */
    z.strictObject({ type: z.literal("target"), id, target: z.string().regex(/^(?:new|(?:entry|npc|character):[a-f0-9]{24})$/) }),
    /** Dispensa a atualização sugerida de um item aprovado. */
    z.strictObject({ type: z.literal("dismiss-update"), id }),
    z.strictObject({ type: z.literal("swap"), id: z.string().max(80), swapped: z.boolean() }),
    /** Nomes lidos que a proposta não usou: vira ficha com os fatos lidos, sem chamar a IA, ou sai da lista de vez. */
    z.strictObject({ type: z.literal("include"), id: z.string().max(80) }),
    z.strictObject({ type: z.literal("dismiss"), id: z.string().max(80) }),
    /** Duas fichas que podem ser a mesma coisa. */
    z.strictObject({ type: z.literal("identity"), id: z.string().max(80), same: z.boolean() }),
    /** Tempo da one-shot (DND-169), sem chamar a IA: o de um marco, tirar um marco, trazer um trecho reservado e o tempo de jogo. */
    z.strictObject({ type: z.literal("estimate"), id, minutes: z.number().int().min(1).max(PLAN_LIMITS.minutes).nullable(), required: z.boolean() }),
    z.strictObject({ type: z.literal("reserve"), id }),
    z.strictObject({ type: z.literal("restore"), id: z.string().max(80) }),
    z.strictObject({ type: z.literal("retime"), ...playTimeSchema.shape }),
])
export type StructureCommand = z.infer<typeof structureCommandSchema>

/** `expected` é a lista que a tela mostrou: se o servidor chegar a outra, nada é aplicado. */
export const structureApproveSchema = z.strictObject({ ids: z.array(id).min(1).max(L.batch), expected: z.array(id).max(L.batch) })
export const structureRedoSchema = z.strictObject({ guidance: long(L.guidance) })
export const structureIdentifySchema = z.strictObject({ text: z.string().max(L.identify, `Selecione até ${L.identify} caracteres.`).refine((value) => value.trim().length > 0, "Não há texto para analisar."), entryId: z.string().regex(/^[a-f0-9]{24}$/).nullable() })

/* ------------------------------------------------------------------ respostas da IA */

/**
 * Campo a mais some; campo obrigatório ausente recusa a resposta inteira. Nenhuma lista e nenhum texto de conteúdo são cortados aqui
 * (DND-161): lista cheia é continuada por outro pedido, e texto longo vira mais de um trecho.
 */
const word = (max: number) => z.string().transform((value) => value.replace(/\s+/g, " ").trim().slice(0, max))
const name = (max: number = L.title) => word(max).refine((value) => value.length > 0)
const prose = z.string().transform((value) => value.trim().slice(0, L.segment)).refine((value) => value.length > 0)
const list = <T extends z.ZodType>(item: T, max: number) => z.array(item).transform((rows) => rows.slice(0, max))
const optional = <T extends z.ZodType>(item: T, max: number) => list(item, max).nullish().transform((rows) => rows ?? [])
const codes = (max: number) => optional(z.string(), max)
const full = z.string().transform((value) => value.trim()).refine((value) => value.length > 0)
const every = <T extends z.ZodType>(item: T) => z.array(item).nullish().transform((rows) => rows ?? [])
/** Uma linha condensada tem vários códigos, e a IA às vezes os copia juntos: "E1 E2". */
const cites = every(z.string()).transform((rows) => rows.flatMap((row) => row.split(/[\s,;]+/).filter(Boolean)))
const segment = z.object({ text: full, cites, invented: z.boolean().nullish().transform(Boolean) })
export type AiSegment = z.infer<typeof segment>
/** Trecho maior que o limite vira outros, com as mesmas origens. */
export const splitLong = <T extends { text: string }>(row: T): T[] => {
    if (row.text.length <= L.segment) return [row]
    const piece = row.text.slice(0, L.segment)
    const at = [piece.lastIndexOf("\n\n") + 1, piece.lastIndexOf(". ") + 1, piece.lastIndexOf(" ")].find((cut) => cut > L.segment / 2) ?? L.segment
    return [{ ...row, text: piece.slice(0, at).trim() }, ...splitLong({ ...row, text: row.text.slice(at).trim() })].filter((part) => part.text)
}
const segments = every(segment).transform((rows) => rows.flatMap(splitLong))
const level = z.number().int().min(1).max(L.level).nullish().catch(null)

/** As mesmas peças para as respostas da preparação de capítulos (DND-129). */
export const aiShape = { word, name, prose, list, optional, codes, segment, segments, every, cites }

export const FACT_KINDS = ["npc", "faction", "location", "item", "quest", "event", "theme", "other"] as const
export const readOutput = z.object({
    facts: z.array(z.object({ kind: z.enum(FACT_KINDS).catch("other"), name: word(L.title).nullish().transform((value) => value ?? ""), text: word(L.segment).refine(Boolean), passage: z.string(), quote: word(L.quote) })),
})
export type ReadOutput = z.infer<typeof readOutput>

const same = z.string().nullish().transform((value) => value ?? null)
const role = word(L.segment)
const contradictions = every(z.object({ topic: name(), reason: word(L.segment), keep: z.string(), drop: z.string() }))
/** Quem tem ficha própria. */
const member = z.object({ is: same, kind: z.enum(SHEET_KINDS), name: name(), aliases: every(name(80)), role, facts: cites })
/** O que cabe dentro de outra ficha: salas, tesouros, objetos menores, figurantes. */
const minor = z.object({ kind: z.enum(SHEET_KINDS).catch("item"), name: name(), within: z.string().nullish().transform((value) => value ?? ""), facts: cites })
export type AiMember = z.infer<typeof member>
export type AiMinor = z.infer<typeof minor>
export type AiContradiction = z.infer<typeof contradictions>[number]
const story = z.object({ synopsis: segments, premise: segments, context: segments, tone: segments, conflict: segments })
const endings = every(z.object({ title: name(), text: segments }))
export const foundationOutput = z.object({ story, endings, cast: every(member), minor: every(minor), contradictions })
/** Quando os fatos não cabem num pedido: cada parte levanta o que tem, e a história é escrita depois, com os resumos. */
const notes = every(z.object({ text: z.string().transform((value) => value.trim()), codes: cites }))
export const condenseOutput = z.object({ lines: notes })
export const surveyOutput = z.object({ cast: every(member), minor: every(minor), notes, contradictions })
export type SurveyOutput = z.infer<typeof surveyOutput>
const pair = z.object({ a: z.coerce.string(), b: z.coerce.string() })
export const unifyOutput = z.object({ same: every(pair), different: every(pair), doubt: every(pair.extend({ reason: word(500).nullish().transform((value) => value ?? "") })) })
export const storyOutput = z.object({ story, endings, contradictions })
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
    relations: every(z.object({ to: z.string(), label: word(80) })),
    steps: z.array(pieces).nullish().transform((value) => value ?? []),
    reward: pieces,
})
export type AiSheet = z.infer<typeof sheet>
export const sheetShape = sheet
export const castOutput = z.object({ sheets: z.array(sheet.extend({ code: z.string() })), contradictions })
/** O que faltou: ficha própria ou um trecho dentro de outra. */
export const coverOutput = z.object({ sheets: every(sheet.extend({ code: z.string() })), into: every(z.object({ codes: cites, to: z.string(), text: segments })) })

const chapter = z.object({ title: name(), text: segments, from: level, to: level, arcs: every(z.string()), involved: every(z.string()) })
export type AiChapter = z.infer<typeof chapter>
/** A continuação pode não trazer capítulo nenhum; a primeira resposta, não. */
export const outlineMoreOutput = z.object({ arcs: every(z.object({ is: same, title: name(), text: segments })), chapters: every(chapter.extend({ is: same })) })
export const outlineOutput = outlineMoreOutput.extend({ chapters: z.array(chapter.extend({ is: same })).refine((rows) => rows.length > 0) })
export type OutlineOutput = z.infer<typeof outlineOutput>

const milestone = z.object({
    title: name(),
    text: segments,
    involved: every(z.string()),
    requires: every(z.string()),
    conditions: segments,
    choices: every(segment.extend({ to: same })).transform((rows) => rows.flatMap(splitLong)),
    consequences: segments,
})
export type AiMilestone = z.infer<typeof milestone>
export const milestoneShape = milestone
export const milestonesOutput = z.object({ milestones: z.array(milestone.extend({ is: same, chapter: z.string() })) })
export type MilestonesOutput = z.infer<typeof milestonesOutput>

/** Refazer um item só: a forma de cada tipo. */
const titled = z.object({ title: name(), text: segments })
export const redoOutput = { story: z.object({ text: segments }), ending: titled, arc: titled, chapter, milestone, sheet: sheet.extend({ title: name(), aliases: every(name(80)) }) }

/* One-shot (DND-169): as mesmas respostas com o tempo, o tipo de desfecho e o que não coube. Formas à parte: a convencional não muda. */

/** Um tempo ou rótulo estranho não derruba o texto: fica sem estimativa. */
export const mark = <const T extends readonly [string, ...string[]]>(values: T) => z.enum(values).nullish().catch(null).transform((value) => value ?? null)
export const estimate = z.coerce.number().transform((value) => Math.round(value)).refine((value) => value >= 1 && value <= PLAN_LIMITS.minutes).nullish().catch(null).transform((value) => value ?? null)
const timed = milestone.extend({ minutes: estimate, required: z.boolean().nullish().catch(null).transform((value) => value ?? true), beat: mark(MILESTONE_BEATS) })
const outcome = titled.extend({ outcome: mark(ENDING_OUTCOMES) })
const cut = z.object({ kind: z.enum(AI_CUT_KINDS).catch("reserved"), title: name(), reason: word(L.segment), facts: cites, minutes: estimate })
export type AiTimed = Partial<Pick<z.infer<typeof timed>, "minutes" | "required" | "beat">>
export type AiCut = z.infer<typeof cut>
const cuts = every(cut)
type Outcome = Partial<Pick<z.infer<typeof outcome>, "outcome">>
/** As respostas que mudam com o formato, com o que só a one-shot traz como opcional. */
export interface StageShapes {
    foundation: z.ZodType<Omit<FoundationOutput, "endings"> & { endings: (FoundationOutput["endings"][number] & Outcome)[] }>
    story: z.ZodType<Omit<z.infer<typeof storyOutput>, "endings"> & { endings: (FoundationOutput["endings"][number] & Outcome)[] }>
    outline: z.ZodType<OutlineOutput & { cuts?: AiCut[] }>
    outlineMore: z.ZodType<OutlineOutput & { cuts?: AiCut[] }>
    milestones: z.ZodType<{ milestones: (MilestonesOutput["milestones"][number] & AiTimed)[] }>
    ending: z.ZodType<z.infer<typeof titled> & Outcome>
    milestone: z.ZodType<AiMilestone & AiTimed>
}
export const CAMPAIGN_SHAPES: StageShapes = { foundation: foundationOutput, story: storyOutput, outline: outlineOutput, outlineMore: outlineMoreOutput, milestones: milestonesOutput, ending: redoOutput.ending, milestone: redoOutput.milestone }
export const ONE_SHOT_SHAPES: StageShapes = {
    foundation: foundationOutput.extend({ endings: every(outcome) }),
    story: storyOutput.extend({ endings: every(outcome) }),
    outline: outlineOutput.extend({ cuts }),
    outlineMore: outlineMoreOutput.extend({ cuts }),
    milestones: z.object({ milestones: z.array(timed.extend({ is: same, chapter: z.string() })) }),
    ending: outcome,
    milestone: timed,
}

/** Conferência do modo Fiel: os números dos trechos que a fonte sustenta. O que não vier na lista não vale. */
export const supportOutput = z.object({ supported: z.array(z.coerce.number().int()) })

export const identifyOutput = z.object({
    mentions: list(z.object({ text: word(L.title).refine((value) => value.length > 1), kind: z.enum([...SHEET_KINDS, "catalog"]), code: same, name: word(L.title).nullish().transform((value) => value ?? "") }), 60),
    relations: optional(z.object({ to: z.string(), label: word(80) }), L.relations),
})
export type IdentifyOutput = z.infer<typeof identifyOutput>
