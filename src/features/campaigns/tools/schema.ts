import { z } from "zod"
import { point, shape } from "../drawings/schema"
import { options } from "./measure-options"
export { modes, options } from "./measure-options"
export type Options = z.infer<typeof options>
const style = z
    .strictObject({ color: z.string().regex(/^#[a-f\d]{6}$/i), stroke: z.number().min(1).max(40), opacity: z.number().min(0.1).max(1) })
    .optional()
export const frame = z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.enum(["pointer", "ping", "focus"]), at: point }),
    z.strictObject({
        kind: z.literal("measure"),
        points: z.array(point).min(2).max(128),
        options,
        style,
    }),
    z.strictObject({ kind: z.literal("preview"), shape }),
])
export const gestureFrame = z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.enum(["pointer", "ping"]), at: point }),
    z.strictObject({
        kind: z.literal("measure"),
        points: z.array(point).min(2).max(128),
        options,
        style,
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
