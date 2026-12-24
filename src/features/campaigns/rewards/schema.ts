import { z } from "zod"
import { PREP_LIMITS } from "../session-prep/constants"
import { coinsSchema } from "../session-prep/schema"
import { COINS_LINE, REWARD_LIMITS as L } from "./constants"

/** Corpo dos comandos das recompensas (DND-138). `If-Match` leva a revisão do prêmio e `X-Operation`, o pedido. */
const character = z.string().regex(/^[a-f\d]{24}$/i).toLowerCase()
/** A linha do roteiro, ou a que ela virou ao mudar de tipo depois de entregue (`lineKey`). */
const item = z.string().regex(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}(:(narrative|item))?$/i, "Confira o que foi escolhido.")
const line = z.union([item, z.literal(COINS_LINE)])
const count = z.number().int().min(1).max(PREP_LIMITS.count)

export const recipientsSchema = z.strictObject({ sessionId: z.uuid(), characterIds: z.array(character).max(L.shares) })
export const deliverSchema = z.strictObject({
    sessionId: z.uuid(),
    shares: z
        .array(z.strictObject({ characterId: character, items: z.array(z.strictObject({ id: item, count })).max(PREP_LIMITS.items), coins: coinsSchema.nullable() }))
        .min(1, "Escolha quem recebe.")
        .max(L.shares)
        .refine((rows) => new Set(rows.map((row) => row.characterId)).size === rows.length, "Há um personagem repetido.")
        .refine((rows) => rows.every((row) => new Set(row.items.map(({ id }) => id)).size === row.items.length), "Há um item repetido."),
    /** Nome que aparece na ficha, quando o do roteiro diz demais. O item perde a ligação com o catálogo. */
    names: z.record(item, z.string().trim().min(1).max(PREP_LIMITS.title)).default({}),
})
/** `recordOnly`: o jogador já gastou ou apagou o que recebeu, e o mestre corrige só o registro. */
export const transferSchema = z
    .strictObject({ lineId: line, from: character, to: character, count: count.nullable(), coins: coinsSchema.nullable(), recordOnly: z.boolean().default(false) })
    .refine((input) => input.from !== input.to, "Escolha outra pessoa para receber.")
    .refine((input) => (input.lineId === COINS_LINE ? input.coins !== null : input.count !== null), "Diga quanto vai mudar de mãos.")
export const undoSchema = z.strictObject({ recordOnly: z.boolean().default(false) })
export type DeliverInput = z.infer<typeof deliverSchema>
export type TransferInput = z.infer<typeof transferSchema>
