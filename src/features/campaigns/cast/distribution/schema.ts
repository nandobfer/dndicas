import { z } from "zod"
import { point } from "../../tokens/schema"
import { DISTRIBUTION_LIMITS as L, PRESENCES } from "./constants"

/** Contratos da distribuição do elenco (DND-157): o que a tela envia e o que a IA pode devolver. */
const objectId = z.string().regex(/^[a-f0-9]{24}$/)
const occurrence = z.string().regex(/^[a-f0-9-]{36}:\d{1,3}:([a-f0-9-]{36})?$/)

export const distributeSchema = z.strictObject({ /** Nulo: todas as cenas da sessão. */ sceneId: objectId.nullable() })
export const occurrenceEditSchema = z.discriminatedUnion("type", [
    /** `in` e `out` valem mais que o roteiro e a IA; `auto` esquece a escolha e o ajuste do mestre. */
    z.strictObject({ type: z.enum(["in", "out", "auto"]), key: occurrence }),
    z.strictObject({ type: z.literal("move"), key: occurrence, position: point }),
    z.strictObject({ type: z.literal("hide"), key: occurrence, hidden: z.boolean() }),
    /** O token que ficou no mapa anterior: tira de lá ou o deixa, e o aviso some. */
    z.strictObject({ type: z.literal("left"), key: occurrence, sceneId: objectId, keep: z.boolean() }),
])
export type OccurrenceEdit = z.infer<typeof occurrenceEditSchema>

const listOf = <T extends z.ZodType>(row: T, idOf: (value: z.infer<T>) => string) => z.array(row).min(1, "Escolha uma cena.").max(40).refine((rows) => new Set(rows.map(idOf)).size === rows.length, "A mesma cena veio duas vezes.")
const model = z.string().min(3).max(300)
export const analyseSchema = z.strictObject({ scenes: listOf(z.strictObject({ id: objectId, /** O pedido que a estimativa mostrou. */ quote: z.string().regex(/^[a-f0-9]{64}$/) }), (row) => row.id), /** Modelo que a tela mostrou ao pedir. */ model })
export const estimateSchema = z.strictObject({ scenes: listOf(objectId, (id) => id).nullable() })
/** Escolha feita ao preparar o elenco: nulo, sem IA. */
export const autoSchema = z.strictObject({ model: model.nullable() })

export const placementOutput = z.object({
    people: z
        .array(
            z
                .object({
                    code: z.string().max(10),
                    presence: z.enum(PRESENCES),
                    cell: z.tuple([z.coerce.number().int(), z.coerce.number().int()]).nullish().catch(null),
                    hidden: z.boolean().catch(true),
                    reason: z.string().catch("").transform((value) => value.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, L.reason)),
                    sure: z.boolean().catch(false),
                })
                .nullable()
                .catch(null),
        )
        .max(400)
        .transform((rows) => rows.flatMap((row) => row ?? []))
        .refine((rows) => rows.length > 0),
})
export type PlacementOutput = z.infer<typeof placementOutput>
