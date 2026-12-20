import { z } from "zod"
const coord = z.number().min(0).max(8192)
const point = z.strictObject({ x: coord, y: coord })
const shape = z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("brush"), radius: z.number().min(1).max(256), points: z.array(point).min(1).max(512) }),
    z.strictObject({ kind: z.literal("rect"), points: z.array(point).length(2) }),
    z.strictObject({ kind: z.literal("polygon"), points: z.array(point).min(3).max(128) }),
])
const common = {
    target: z.union([z.enum(["shared", "players", "all"]), z.string().regex(/^[a-f0-9]{24}$/)]),
    revision: z.int().nonnegative(),
    stamp: z.string().max(50),
}
export const explorationCommand = z.union([
    z.strictObject({ ...common, action: z.literal("reset") }),
    z.strictObject({ ...common, action: z.enum(["reveal", "hide"]), shape }),
])
export type FogShape = z.infer<typeof shape>
export type FogCommand = z.infer<typeof explorationCommand>
export type Manifest = { scope: string; revision: number; parts: Record<string, number> }
