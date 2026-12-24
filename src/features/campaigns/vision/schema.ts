import { z } from "zod"
import type { SceneView, Wall } from "./scene"
const range = z.number().min(0).max(10000),
    color = z.string().regex(/^#[0-9a-f]{6}$/i),
    intensity = z.number().min(0).max(1)
const beam = { enabled: z.boolean(), direction: z.number().min(-360).max(360), angle: z.number().positive().max(360) }
export const ambient = z.strictObject({
    level: z.enum(["bright", "dim", "dark"]),
    shared: z.boolean(),
    color,
    intensity,
    manualFog: z.boolean().optional(),
    persistent: z.boolean().optional(),
})
export const light = z
    .strictObject({ ...beam, bright: range, dim: range, color, intensity })
    .refine((l) => !l.enabled || l.bright + l.dim > 0)
export const sight = z.strictObject({
    ...beam,
    range,
    dark: range,
    suspended: z.boolean(),
    shared: z.boolean(),
    member: z
        .string()
        .regex(/^[a-f\d]{24}$/)
        .optional(),
})
export type Ambient = z.infer<typeof ambient>
export type Light = z.infer<typeof light>
export type Sight = z.infer<typeof sight>
export const daylight: Ambient = { level: "bright", shared: false, color: "#ffffff", intensity: 1 }
export const normal: Sight = { enabled: true, range: 60, dark: 0, angle: 360, direction: 0, shared: true, suspended: false }
export type Vision = {
    shared: boolean
    empty: boolean
    ambient?: Ambient
    as?: string
    /** Quadro entregue pela sala. Uma resposta HTTP da mesma revisão não o substitui. */
    live?: true
    missing?: string[]
    memory?: import("../exploration/schema").Manifest
    fogRevision?: number
    /** Luzes e observadores do jogador, para o navegador dele calcular a visão. */
    scene?: SceneView
    /** Segmentos que bloqueiam a visão e o movimento. */
    walls?: Wall[]
    /** Segmentos que bloqueiam só o movimento. */
    voids?: Wall[]
}
export const visionCommand = z.strictObject({ action: z.literal("ambient"), stamp: z.string().max(50), ambient })
