import { explorationCommand } from "../../exploration/schema"
import { z } from "zod"
import { visionCommand } from "../../vision/schema"
import { point, command as tokens, trajectory } from "../../tokens/schema"
import { barrierCommand } from "../../barriers/schema"
import { command as drawings } from "../../drawings/schema"
const ref = z.strictObject({ type: z.enum(["token", "drawing"]), id: z.string().regex(/^[a-f0-9]{24}$/), revision: z.int().positive() })
export type Ref = z.infer<typeof ref>
export const group = z
    .strictObject({
        action: z.enum(["move", "duplicate", "paste", "delete"]),
        targets: z.array(ref).min(1).max(600),
        delta: point.optional(),
        ...trajectory,
    })
    .refine(
        (c) =>
            new Set(c.targets.map((t) => t.type + t.id)).size === c.targets.length &&
            c.targets.filter((t) => t.type === "token").length <= 100 &&
            !!c.delta === ["move", "paste"].includes(c.action),
    )
export type Group = z.infer<typeof group>
export const edit = z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("vision"), cmd: visionCommand }),
    z.strictObject({ kind: z.literal("exploration"), cmd: explorationCommand }),
    z.strictObject({ kind: z.literal("barriers"), cmd: barrierCommand }),
    z.strictObject({ kind: z.literal("tokens"), cmd: tokens }),
    z.strictObject({ kind: z.literal("drawings"), cmd: drawings }),
    z.strictObject({ kind: z.literal("group"), cmd: group }),
])
export type Edit = z.infer<typeof edit>
export type Cursor = { undo?: string; redo?: string; sequence: number }
