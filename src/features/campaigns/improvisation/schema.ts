import { z } from "zod"
import { DIFFICULTIES } from "../encounters/constants"
import { unitKey } from "../encounters/schema"
import { PLAN_LIMITS } from "../plan/constants"
import { prepContentSchema } from "../session-prep/schema"
import { IMPROVISATION_KINDS, IMPROVISATION_LIMITS as L, IMPROVISED_RECORDS } from "./constants"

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

export const improvisationContentSchema = z
    .strictObject({
        title: text(L.title).min(1, "Dê um título ao improviso."),
        records: z.array(improvisedRecordSchema).max(L.records, `Um improviso aceita até ${L.records} registros.`),
        blocks: z.array(improvisedBlockSchema).max(L.blocks, `Um improviso aceita até ${L.blocks} trechos.`),
        difficulty: improvisedDifficultySchema.nullable(),
    })
    .superRefine((value, ctx) => {
        const repeated = (ids: string[]) => new Set(ids).size !== ids.length
        if (repeated(value.records.map((row) => row.id)) || repeated(value.records.map((row) => row.key))) ctx.addIssue({ code: "custom", path: ["records"], message: "Há registros repetidos." })
        if (repeated(value.blocks.map((row) => row.id)) || repeated(value.blocks.flatMap((row) => row.replaces?.id ?? []))) ctx.addIssue({ code: "custom", path: ["blocks"], message: "Há trechos repetidos." })
        if (value.blocks.some((row) => row.replaces && row.replaces.before.kind !== row.content.kind)) ctx.addIssue({ code: "custom", path: ["blocks"], message: "O tipo de um trecho não muda." })
        if (!value.records.length && !value.blocks.length && !value.difficulty) ctx.addIssue({ code: "custom", path: ["records"], message: "O improviso está vazio." })
    })
export type ImprovisationContent = z.infer<typeof improvisationContentSchema>

export const improvisationPlaceSchema = z.strictObject({ sessionId: uuid, sceneId: uuid.nullable() })
export type ImprovisationPlace = z.infer<typeof improvisationPlaceSchema>

/** O que a tela muda: os textos. Identidades, trechos trocados e o ajuste do encontro ficam como o servidor os montou. */
export const improvisationEditSchema = z.strictObject({
    title: improvisationContentSchema.shape.title,
    records: z.array(improvisedRecordSchema.pick({ id: true, title: true, text: true, secret: true, stock: true }).strict()).max(L.records),
    blocks: z.array(improvisedBlockSchema.pick({ id: true, content: true }).strict()).max(L.blocks),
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

export const improvisationFilterSchema = z.object({ session: uuid.nullable().default(null), scene: uuid.nullable().default(null), status: z.enum(["draft", "all"]).default("draft") })
export const improvisationKindSchema = z.enum(IMPROVISATION_KINDS)
