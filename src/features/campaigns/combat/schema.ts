import { z } from "zod"
import { PatchSheetSchema } from "@/features/character-sheets/types/character-sheet.types"
import { DiceRollModeSchema } from "@/features/dice-roller/schemas"
import { destination } from "../dice/schema"

import { MADDOX_CONDITION_LABELS as conditions } from "@/features/maddox/constants"
export { conditions }
const key = z.string().regex(/^(character|npc):[a-f0-9]{24}$/)
const amount = z.int().min(0).max(1000000)
export const fields = PatchSheetSchema.pick({
    hpCurrent: true,
    hpTemp: true,
    hpMax: true,
    spellSlots: true,
    resourceCharges: true,
    exhaustion: true,
}).strict()
export const hpAdjustment = z.strictObject({ action: z.enum(["damage", "heal"]), amount })
export const change = z.union([
    hpAdjustment,
    z.strictObject({ action: z.literal("set"), fields }),
    z.strictObject({
        action: z.literal("condition"),
        name: z.enum(Object.keys(conditions) as (keyof typeof conditions)[]),
        enabled: z.boolean(),
    }),
    z.strictObject({ action: z.literal("focus"), spell: z.string().trim().max(100).nullable() }),
])
export const command = z.union([
    z.strictObject({ action: z.enum(["create", "start", "end", "next", "previous", "round+", "round-", "sort"]) }),
    z.strictObject({ action: z.enum(["add", "remove"]), key }),
    z.strictObject({ action: z.literal("initiative"), key, total: z.int().min(-999).max(999) }),
    z.strictObject({ action: z.literal("move"), key, index: z.int().nonnegative() }),
    z.strictObject({ action: z.literal("state"), key, change }),
])
export const request = z.strictObject({ operation: z.uuid(), revision: z.int().nonnegative(), cmd: command })
export const groups = ["actions", "bonusActions", "reactions", "legendaryActions", "lairActions", "traits"] as const
export const linked = z.strictObject({
    operation: z.uuid(),
    key,
    revision: z.int().positive(),
    mode: DiceRollModeSchema,
    roll: z.enum(["initiative", "ability", "skill", "save", "attack", "damage", "magic"]),
    choice: z.string().max(80).optional(),
    group: z.enum(groups).optional(),
    encounter: z.string().max(40).optional(),
    to: destination.optional(),
})
export type Linked = z.infer<typeof linked>
export type Choice = Pick<Linked, "roll" | "choice" | "group">
export type Command = z.infer<typeof command>
export type Change = z.infer<typeof change>
export type RequestData = z.infer<typeof request>
export type Fight = {
    revision: number
    encounter: string
    status: "preparing" | "running" | "ended"
    round: number
    active: string | null
    manual: boolean
    slots: { key: string; total: number | null; join: number }[]
}
export type ActorView = {
    id: string
    key?: string
    revision?: number
    name: string
    kind: "npc" | "character"
    tokens: string[]
    public: boolean
    edit: boolean
    image?: string
    number?: number
    member?: string
    hp?: { current: number; max: number; temp: number }
    band?: string
    conditions: (keyof typeof conditions)[]
    focus: boolean
    spell?: string
    initiative?: number | null
    active: boolean
    /** Andar de quem não está neste mapa; só o mestre recebe. */
    floor?: string
    ca?: number | string
}
export type Snapshot = {
    sequence: number
    revision: number
    encounter: string
    status: Fight["status"]
    round: number
    actors: ActorView[]
}
export type CombatEvent =
    | { type: "combat-state"; snapshot: Snapshot; requestId?: string }
    | { type: "combat-part"; actors: ActorView[] }
    | { type: "combat-ack" | "combat-refused"; operation: string; revision?: number }
