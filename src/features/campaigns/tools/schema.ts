import { z } from "zod"
import { point, shape } from "../drawings/schema"
export const modes = {
    ruler: "Régua",
    path: "Trajetória",
    cone: "Cone",
    radius: "Raio",
    beam: "Linha",
    area: "Quadrado",
}
export const options = z.strictObject({
    mode: z.enum(Object.keys(modes) as (keyof typeof modes)[]),
    angle: z.number().min(1).max(360),
    range: z.number().min(0).max(1e6),
    width: z.number().positive().max(1e6),
    snap: z.boolean(),
})
export type Options = z.infer<typeof options>
export const frame = z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.enum(["pointer", "ping", "focus"]), at: point }),
    z.strictObject({
        kind: z.literal("measure"),
        points: z.array(point).min(2).max(128),
        options,
    }),
    z.strictObject({ kind: z.literal("preview"), shape }),
])
export const gestureFrame = z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.enum(["pointer", "ping"]), at: point }),
    z.strictObject({
        kind: z.literal("measure"),
        points: z.array(point).min(2).max(128),
        options,
    }),
    z.strictObject({ kind: z.literal("preview"), shape }),
])
export type Visual = z.infer<typeof frame>
export type GestureVisual = z.infer<typeof gestureFrame>
export type Signal = {
    campaignId: string
    version: number
    accessVersion: number
    sceneId: string
    memberId: string
    sequence: number
    focus?: string
    cancel: boolean
}
export type Packet = Signal & {
    visual: Visual
    at: number
    deliveredAt: number
}
export const gestureBody = z.union([
    z.strictObject({
        session: z.literal("reserve"),
        previous: z.uuid().optional(),
        requestId: z.uuid().optional(),
        retry: z.boolean().optional(),
        order: z.strictObject({ tab: z.uuid(), generation: z.int().positive() }).optional(),
    }),
    z.strictObject({
        session: z.uuid(),
        sequence: z.int().positive(),
        visual: gestureFrame.optional(),
    }),
])
export const focusBody = z.strictObject({ at: point })
