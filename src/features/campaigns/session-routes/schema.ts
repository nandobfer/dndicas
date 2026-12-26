import { z } from "zod"
import { prepRefSchema } from "../session-prep/schema"
import { EDITABLE_ROUTES, ROUTE_KEYS, ROUTE_LIMITS as L, SCENE_MODES } from "./constants"

/** O que a tela envia sobre os caminhos de uma sessão (DND-175). */
const uuid = z.uuid()
const objectId = z.string().regex(/^[a-f0-9]{24}$/)
const long = (max: number) => z.string().trim().max(max, `Use até ${max} caracteres.`)
const minutes = z.number().int().min(1).max(L.minutes).nullable()
const route = z.enum(EDITABLE_ROUTES)

export const routeExtraSchema = z.strictObject({
    id: uuid,
    title: long(L.title).min(1, "Dê um nome à cena."),
    summary: long(L.summary),
    text: long(L.text),
    minutes,
    after: uuid.nullable(),
    involved: z.array(objectId).max(L.involved),
    sceneId: objectId.nullable(),
    imageId: objectId.nullable(),
    locked: z.boolean(),
})
export const routeCommandSchema = z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("target"), route, minutes }),
    z.strictObject({ type: z.literal("scene"), route, id: uuid, mode: z.enum(SCENE_MODES), minutes, how: long(L.text), transition: long(L.text) }),
    z.strictObject({ type: z.literal("lock"), route, id: uuid, locked: z.boolean() }),
    /** Sem destino, a pista volta para onde estava. */
    z.strictObject({ type: z.literal("clue"), route, id: uuid, to: z.strictObject({ sceneId: uuid, text: long(L.text).min(1, "Diga como a pista é descoberta."), source: prepRefSchema.nullable() }).nullable() }),
    z.strictObject({ type: z.literal("extra"), route: z.literal("extended"), extra: routeExtraSchema }),
    z.strictObject({ type: z.literal("extra-remove"), route: z.literal("extended"), id: uuid }),
])
export type RouteCommand = z.infer<typeof routeCommandSchema>

export const routeEstimateSchema = z.strictObject({ route, minutes: z.number().int().min(1).max(L.minutes) })
export const routeStartSchema = routeEstimateSchema.extend({ operation: uuid })
export type RouteStartInput = z.infer<typeof routeStartSchema>
export const clueOptionsSchema = z.strictObject({ route, clueId: uuid, operation: uuid })
export type ClueOptionsInput = z.infer<typeof clueOptionsSchema>
export const routeStopSchema = z.strictObject({ operation: uuid })
export const routeChooseSchema = z.strictObject({ route: z.enum(ROUTE_KEYS) })
