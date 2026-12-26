import { z } from "zod"
import { DIFFICULTIES } from "../encounters/constants"
import { unitKey } from "../encounters/schema"
import { PLAN_LIMITS } from "../plan/constants"
import { prepContentSchema } from "../session-prep/schema"
import { IMPROVISATION_KINDS, IMPROVISATION_LIMITS as L, IMPROVISED_RECORDS } from "./constants"
import { TIME_ACTIONS, TIME_LIMITS as T } from "./time"

/** Contratos dos improvisos (DND-144): o que fica guardado e o que a tela envia. O que o modelo escreve está em `server/improvisation/agent-schema.ts`. */

const uuid = z.uuid()
const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "Identificador inválido.").toLowerCase()
const text = (max: number) => z.string().trim().max(max, `Use até ${max} caracteres.`)

export const stockRowSchema = z.strictObject({
    id: uuid,
    name: text(L.itemName).min(1, "Dê um nome ao item."),
    /** Item do catálogo; sem ele, é só um nome. */
    itemId: objectId.nullable(),
    price: text(L.price),
    /** Nulo: sem limite definido. */
    quantity: z.number().int().min(0).max(L.quantity).nullable(),
})
export type StockRow = z.infer<typeof stockRowSchema>

export const improvisedRecordSchema = z.strictObject({
    /** Identidade reservada: é a da entrada do diário quando ela for criada, então os trechos já apontam para ela. */
    id: objectId,
    /** Nome curto com que o modelo se refere a este registro. */
    key: text(40).min(1),
    kind: z.enum(IMPROVISED_RECORDS),
    title: text(L.title).min(1, "Dê um nome."),
    text: text(L.text),
    /** Vai para um bloco que os jogadores nunca leem, mesmo que a entrada seja compartilhada depois. */
    secret: text(L.secret),
    stock: z.array(stockRowSchema).max(L.stock, `O estoque aceita até ${L.stock} itens.`),
    relations: z.array(z.strictObject({ entryId: objectId, label: text(L.label) })).max(L.relations),
})
export type ImprovisedRecord = z.infer<typeof improvisedRecordSchema>

export const improvisedBlockSchema = z.strictObject({
    id: uuid,
    content: prepContentSchema,
    /** Troca um trecho que já está no roteiro, como ele estava quando foi lido. */
    replaces: z.strictObject({ id: uuid, revision: z.number().int().min(0), before: prepContentSchema }).nullable(),
})
export type ImprovisedBlock = z.infer<typeof improvisedBlockSchema>

/** Quem fica fora ou volta ao encontro para ele chegar à dificuldade pedida. */
export const improvisedDifficultySchema = z.strictObject({
    blockId: uuid,
    revision: z.number().int().min(0),
    title: z.string(),
    target: z.enum(DIFFICULTIES),
    out: z.boolean(),
    keys: z.array(unitKey).min(1),
    names: z.array(z.strictObject({ name: z.string(), count: z.number().int().min(1) })),
    before: z.string(),
    after: z.string(),
})
export type ImprovisedDifficulty = z.infer<typeof improvisedDifficultySchema>

const estimateShape = { minutes: z.number().int().min(1).max(PLAN_LIMITS.minutes).nullable(), required: z.boolean() }
const timeStepSchema = z.strictObject({ id: uuid, text: text(T.stepText).min(1, "Descreva o passo."), minutes: z.number({ error: "Diga quantos minutos." }).int("Use minutos inteiros.").min(T.step.min, "Use ao menos 1 minuto.").max(T.step.max, `Use até ${T.step.max} minutos.`), sceneId: uuid.nullable(), epilogue: z.boolean().optional(), reserved: z.boolean().optional() })
/** Além dos passos do agente, cabe um por cena com tempo guardado e o do epílogo: guardar tempo depois não impede de conferir nem de editar. */
const ALL_STEPS = T.steps + PLAN_LIMITS.nodes + 1
/** O plano de uma opção de tempo (DND-176). O total é sempre a soma dos passos. */
export const timePlanSchema = z.strictObject({
    transition: text(T.transition),
    steps: z.array(timeStepSchema).min(1, "Deixe ao menos um passo.").max(ALL_STEPS),
    consequences: text(T.consequences),
    /** `minutes` nulo: a duração fica como está. */
    scenes: z.array(z.strictObject({ sceneId: uuid, ...estimateShape, before: z.strictObject(estimateShape) })).max(T.scenes),
    /** Fatos da partida de que ela parte, com o texto de quando foram lidos. */
    facts: z.array(z.strictObject({ key: z.string().max(80), text: z.string() })).max(T.facts),
})
export type TimePlan = z.infer<typeof timePlanSchema>

/** O pedido de tempo que acompanha a mensagem ao Agente Opex. */
export const timeRequestSchema = z.strictObject({
    requestId: uuid,
    action: z.enum(TIME_ACTIONS),
    minutes: z.number().int().min(T.minutes.min).max(T.minutes.max).nullable(),
    told: text(T.told).default(""),
    place: z.strictObject({ sessionId: uuid, sceneId: uuid.nullable() }).nullable(),
    replaces: uuid.optional(),
})

export const improvisationContentSchema = z
    .strictObject({
        title: text(L.title).min(1, "Dê um título ao improviso."),
        records: z.array(improvisedRecordSchema).max(L.records, `Um improviso aceita até ${L.records} registros.`),
        blocks: z.array(improvisedBlockSchema).max(L.blocks, `Um improviso aceita até ${L.blocks} trechos.`),
        difficulty: improvisedDifficultySchema.nullable(),
        /** Ausente em tudo o que não é um ajuste de tempo. */
        time: timePlanSchema.optional(),
    })
    .superRefine((value, ctx) => {
        const repeated = (ids: string[]) => new Set(ids).size !== ids.length
        if (repeated(value.records.map((row) => row.id)) || repeated(value.records.map((row) => row.key))) ctx.addIssue({ code: "custom", path: ["records"], message: "Há registros repetidos." })
        if (repeated(value.blocks.map((row) => row.id)) || repeated(value.blocks.flatMap((row) => row.replaces?.id ?? []))) ctx.addIssue({ code: "custom", path: ["blocks"], message: "Há trechos repetidos." })
        if (value.blocks.some((row) => row.replaces && row.replaces.before.kind !== row.content.kind)) ctx.addIssue({ code: "custom", path: ["blocks"], message: "O tipo de um trecho não muda." })
        if (!value.records.length && !value.blocks.length && !value.difficulty && !value.time) ctx.addIssue({ code: "custom", path: ["records"], message: "O improviso está vazio." })
    })
export type ImprovisationContent = z.infer<typeof improvisationContentSchema>

export const improvisationPlaceSchema = z.strictObject({ sessionId: uuid, sceneId: uuid.nullable() })
export type ImprovisationPlace = z.infer<typeof improvisationPlaceSchema>

/** O que a tela muda: os textos. Identidades, trechos trocados e o ajuste do encontro ficam como o servidor os montou. */
export const improvisationEditSchema = z.strictObject({
    title: improvisationContentSchema.shape.title,
    records: z.array(improvisedRecordSchema.pick({ id: true, title: true, text: true, secret: true, stock: true }).strict()).max(L.records),
    blocks: z.array(improvisedBlockSchema.pick({ id: true, content: true }).strict()).max(L.blocks),
    time: timePlanSchema.pick({ transition: true, consequences: true }).extend({ steps: z.array(timeStepSchema.pick({ id: true, text: true, minutes: true }).strict()).min(1, "Deixe ao menos um passo.").max(ALL_STEPS) }).strict().optional(),
})
export type ImprovisationEdit = z.infer<typeof improvisationEditSchema>

export const destinationSchema = z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("scene"), sessionId: uuid, sceneId: uuid }),
    z.strictObject({ type: z.literal("new-scene"), sessionId: uuid, title: text(PLAN_LIMITS.title).min(1, "Dê um nome à cena.") }),
    /** Só os registros, sem mexer em roteiro nenhum. */
    z.strictObject({ type: z.literal("world") }),
])
export type ImprovisationDestination = z.infer<typeof destinationSchema>

export const incorporateSchema = z.strictObject({
    /** Ausente: a cena em que o improviso nasceu. */
    destination: destinationSchema.optional(),
    /** Por registro: a entrada que já existe, ou `new` para criar mesmo havendo uma parecida. */
    choices: z.record(objectId, z.union([z.literal("new"), objectId])).default({}),
})
export type IncorporateInput = z.input<typeof incorporateSchema>

export const improvisationFilterSchema = z.object({ session: uuid.nullable().default(null), /** `none`: pedidos sem nenhuma cena escolhida. */ scene: z.union([uuid, z.literal("none")]).nullable().default(null), /** As opções de um pedido de tempo. */ request: uuid.nullable().default(null), status: z.enum(["draft", "all"]).default("draft") })
export const improvisationKindSchema = z.enum(IMPROVISATION_KINDS)
