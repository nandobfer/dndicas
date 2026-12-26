import { z } from "zod"
import { chapterStartSchema, pacingSchema } from "../chapters/schema"
import { JOURNAL_CATALOG_KINDS, JOURNAL_LIMITS } from "../journal/constants"
import { PLAN_LIMITS } from "../plan/constants"
import { REWARD_LIMITS, REWARD_TYPES } from "../rewards/constants"
import { STRUCTURE_FREEDOMS, STRUCTURE_LIMITS as S } from "../structure/constants"
import { aiShape } from "../structure/schema"
import { ENCOUNTER_TYPES, PREP_LIMITS as L, PREP_REWRITES, SCENE_TYPES, TEXT_BLOCKS } from "./constants"

/** Contratos da preparação de sessões (DND-130): o conteúdo de cada bloco, o que a tela envia e o que a IA pode devolver. */

const uuid = z.uuid()
const objectId = z.string().regex(/^[a-f0-9]{24}$/)
const long = (max: number) => z.string().trim().max(max, `Use até ${max} caracteres.`)
const title = long(L.title)
const field = long(L.field)
const count = z.number().int().min(1).max(L.count)

/* ------------------------------------------------------------------ conteúdo */

/**
 * De quem ou do que se fala. `entry` é alguém desta campanha; `catalog`, uma definição que serve a qualquer mesa. Sem nenhum dos
 * dois, ainda é só um nome. Três goblins são uma referência com quantidade 3, e não três registros.
 */
export const prepRefSchema = z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("entry"), id: objectId }),
    z.strictObject({ type: z.literal("catalog"), kind: z.enum(JOURNAL_CATALOG_KINDS), id: objectId }),
])
export type PrepRef = z.infer<typeof prepRefSchema>
const ref = prepRefSchema.nullable()

const coin = z.number().int().min(0).max(REWARD_LIMITS.coins)
export const coinsSchema = z.strictObject({ pp: coin, gp: coin, ep: coin, sp: coin, cp: coin })

const paceShape = { type: z.enum(SCENE_TYPES), required: z.boolean(), minutes: z.number().int().min(1).max(PLAN_LIMITS.minutes).nullable() }
export const prepContentSchema = z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.enum(TEXT_BLOCKS.filter((kind): kind is Exclude<(typeof TEXT_BLOCKS)[number], "pace"> => kind !== "pace")), title, text: long(L.text) }),
    /** O que a cena é: obrigatória ou não, de que tipo e quanto dura. Um por cena. */
    z.strictObject({ kind: z.literal("pace"), title, text: long(L.text), ...paceShape }),
    z.strictObject({ kind: z.literal("npc"), title, ref, objective: field, knows: field, hides: field, attitude: field, play: field }),
    z.strictObject({
        kind: z.literal("clue"),
        title,
        ref,
        important: z.boolean(),
        truth: field,
        reveals: field,
        /** Formas de descobrir: `source` é quem ou o que leva a ela, e `sceneId`, onde. */
        ways: z.array(z.strictObject({ id: uuid, text: long(L.row).min(1), source: ref, sceneId: uuid.nullable() })).max(L.ways),
    }),
    z.strictObject({
        kind: z.literal("encounter"),
        title,
        ref,
        type: z.enum(ENCOUNTER_TYPES),
        participants: z.array(z.strictObject({ id: uuid, name: title.min(1), ref, count, role: long(L.row) })).max(L.participants),
        objective: field,
        terrain: field,
        checks: z.array(z.strictObject({ id: uuid, text: long(L.row).min(1) })).max(L.checks),
        strategies: field,
        escape: field,
        surrender: field,
        effects: field,
    }),
    /** O tipo da linha e as moedas são opcionais: roteiros e versões de antes da DND-138 não os têm. */
    z.strictObject({
        kind: z.literal("reward"),
        title,
        text: long(L.text),
        items: z.array(z.strictObject({ id: uuid, name: title.min(1), ref, count, type: z.enum(REWARD_TYPES).optional() })).max(L.items),
        coins: coinsSchema.optional(),
    }),
])
export type PrepContent = z.infer<typeof prepContentSchema>
type Holding<C, K> = C extends { kind: infer Kinds } ? (K extends Kinds ? C : never) : never
export type PrepContentOf<K extends PrepContent["kind"]> = Holding<PrepContent, K>

/* ------------------------------------------------------------------ o que a tela envia */

const revision = z.number().int().min(0)
export const prepStartSchema = z
    .strictObject({
        sessions: z
            .array(z.strictObject({ id: uuid, /** Revisão que a tela viu; 0, sem preparação. */ revision, /** Nulo: o que a sessão e o capítulo citam. */ scopes: chapterStartSchema.shape.chapters.element.shape.scopes }))
            .min(1, "Escolha uma sessão.")
            .max(L.batch, `Prepare até ${L.batch} sessões por vez.`),
        ...pacingSchema.shape,
        freedom: z.enum(STRUCTURE_FREEDOMS),
        guidance: long(L.guidance),
        houseRules: long(S.houseRules),
    })
    .refine((value) => new Set(value.sessions.map((session) => session.id)).size === value.sessions.length, "Há sessões repetidas.")
export type PrepStartInput = z.infer<typeof prepStartSchema>

export const blockAddSchema = z.strictObject({ id: uuid, sceneId: uuid.nullable(), index: z.number().int().min(0).max(L.blocks).nullable(), content: prepContentSchema })
export type BlockAddInput = z.infer<typeof blockAddSchema>

export const blockCommandSchema = z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("edit"), content: prepContentSchema }),
    z.strictObject({ type: z.literal("lock"), locked: z.boolean() }),
    z.strictObject({ type: z.literal("move"), sceneId: uuid.nullable(), index: z.number().int().min(0).max(L.blocks) }),
    z.strictObject({ type: z.literal("remove") }),
    /** Fica com a versão sugerida ou a dispensa. */
    z.strictObject({ type: z.literal("suggestion"), use: z.boolean() }),
])
export type BlockCommand = z.infer<typeof blockCommandSchema>

export const sceneCommandSchema = z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("add"), id: uuid, title: long(PLAN_LIMITS.title).min(1, "Dê um nome."), index: z.number().int().min(0).max(PLAN_LIMITS.nodes).nullable() }),
    z.strictObject({ type: z.literal("edit"), id: uuid, title: long(PLAN_LIMITS.title).min(1, "Dê um nome."), summary: long(PLAN_LIMITS.text) }),
    /** Posição entre as cenas da sessão. */
    z.strictObject({ type: z.literal("move"), id: uuid, index: z.number().int().min(0).max(PLAN_LIMITS.nodes) }),
    z.strictObject({ type: z.literal("remove"), id: uuid }),
])
export type SceneCommand = z.infer<typeof sceneCommandSchema>

export const rewriteSchema = z
    .strictObject({ mode: z.enum(PREP_REWRITES), target: z.discriminatedUnion("type", [z.strictObject({ type: z.literal("block"), id: uuid }), z.strictObject({ type: z.literal("scene"), id: uuid })]), guidance: long(L.guidance) })
    .refine((value) => value.target.type === "block" || value.mode === "redo", "Escolha um trecho da cena.")
export type RewriteInput = z.infer<typeof rewriteSchema>

export const prepVersionSchema = z.strictObject({ name: long(L.versionName).min(1, "Dê um nome à versão.") })
/** `blockId` nulo restaura a sessão inteira. */
export const prepRestoreSchema = z.strictObject({ blockId: uuid.nullable() })
/** Quem vira ficha: o próprio bloco ou alguém listado nele. */
export const recordsSchema = z.strictObject({ items: z.array(z.strictObject({ blockId: uuid, rowId: uuid.nullable() })).min(1).max(40) })
export type RecordsInput = z.infer<typeof recordsSchema>
export const houseRulesSchema = z.strictObject({ houseRules: long(S.houseRules) })
export const resourceSchema = z.strictObject({ kind: z.enum(["scene", "image"]), id: objectId.nullable() })

/* ------------------------------------------------------------------ respostas da IA */

/** Nenhuma lista é cortada aqui (DND-161): o que passar do que um bloco aceita continua em outro. */
const { word, name, every, segment, segments } = aiShape
const same = z.string().nullish().transform((value) => value ?? null)
const clamped = (value: number) => Math.min(360, Math.max(5, Math.round(value)))
const amount = z.coerce.number().int().min(1).max(L.count).nullish().catch(null).transform((value) => value ?? 1)

/** A continuação pode não trazer cena nenhuma; a primeira resposta, não. */
export const sceneOutlineMoreOutput = z.object({
    scenes: every(
        z.object({
            is: same,
            title: name(),
            type: z.enum(SCENE_TYPES).catch("exploration"),
            required: z.boolean().nullish().transform((value) => value ?? true),
            /** Zero: o que esta cena traz não muda o tempo da que já está pronta. */
            minutes: z.coerce.number().transform((value) => (value > 0 ? clamped(value) : 0)),
            summary: segments,
            involved: every(z.string()),
            covers: every(z.string()),
            /** Só quando o previsto vai em partes: depois de que cena pronta esta entra. */
            after: same,
        }),
    ),
    clues: every(z.object({ code: same, title: name(), truth: segment.transform((value) => [value]), important: z.boolean().nullish().transform(Boolean), scenes: every(z.string()) })),
})
export const sceneOutlineOutput = sceneOutlineMoreOutput.refine((value) => value.scenes.length > 0)
export type SceneOutline = z.infer<typeof sceneOutlineOutput>["scenes"][number]
export type ClueOutline = z.infer<typeof sceneOutlineOutput>["clues"][number]

/** A IA escreve um trecho; vira lista porque um texto que veio em pedaços junta todos, cada um com a origem dele. */
const one = segment.nullish().transform((value) => (value ? [value] : []))
const npcShape = { is: same, name: name(), objective: one, knows: one, hides: one, attitude: one, play: one }
const wayRow = segment.extend({ via: same })
const clueShape = { is: same, name: name(), important: z.boolean().nullish().transform(Boolean), truth: one, reveals: one, ways: every(wayRow) }
const encounterShape = {
    is: same,
    name: name(),
    type: z.enum(ENCOUNTER_TYPES).catch("social"),
    participants: every(z.object({ who: name(), count: amount, role: word(L.row) })),
    objective: one,
    terrain: one,
    checks: every(segment),
    strategies: one,
    escape: one,
    surrender: one,
    effects: one,
}
const coinAmount = z.coerce.number().int().min(0).max(REWARD_LIMITS.coins).nullish().catch(null).transform((value) => value ?? 0)
const coins = z.object({ pp: coinAmount, gp: coinAmount, ep: coinAmount, sp: coinAmount, cp: coinAmount }).nullish().catch(null).transform((value) => value ?? null)
const rewardShape = { is: same, name: name(), text: segments, items: every(z.object({ who: name(), count: amount, type: z.enum(REWARD_TYPES).nullish().catch(null).transform((value) => value ?? "treasure") })), coins }
const textShape = { title: word(L.title).nullish().transform((value) => value ?? ""), text: segments }
const npc = z.object(npcShape)
const clue = z.object(clueShape)
const encounter = z.object(encounterShape)
const reward = z.object(rewardShape)
const prose = z.object(textShape)
export type AiNpc = z.infer<typeof npc>
export type AiClue = z.infer<typeof clue>
export type AiEncounter = z.infer<typeof encounter>
export type AiReward = z.infer<typeof reward>
export type AiProse = z.infer<typeof prose>

export const sceneOutput = z.object({
    aloud: segments,
    development: segments,
    npcs: every(npc),
    clues: every(clue),
    encounters: every(encounter),
    rewards: every(reward),
    pace: segments,
    alternatives: every(prose),
    notes: segments,
})
export type SceneOutput = z.infer<typeof sceneOutput>
export const clueWaysOutput = z.object({ clues: z.array(z.object({ code: z.string(), ways: every(wayRow.extend({ scene: same })) })) })
export const recapOutput = z.object({ recap: segments })
export const frameOutput = z.object({
    resume: segments,
    opening: segments,
    notes: segments,
    spotlights: every(z.object({ character: z.string(), scene: same, text: segments })),
    endings: every(prose),
    hooks: every(prose),
})
/** Refazer um trecho: a forma de cada tipo. */
export const rewriteOutput = { text: prose, npc, clue, encounter, reward }
export const NAME_MAX = JOURNAL_LIMITS.title
