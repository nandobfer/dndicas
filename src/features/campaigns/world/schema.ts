import { z } from "zod"
import { JOURNAL_BEING_STATUSES, JOURNAL_LIMITS, JOURNAL_QUEST_STATUSES, JOURNAL_VISIBILITY_MODES } from "../journal/constants"
import { journalObjectId } from "../journal/schema"
import { WORLD_KINDS, WORLD_LIMITS } from "./constants"

export const worldFiltersSchema = z.object({
    kind: z.enum(WORLD_KINDS).nullable(),
    status: z.enum([...JOURNAL_QUEST_STATUSES, ...JOURNAL_BEING_STATUSES]).nullable(),
    audience: z.enum(JOURNAL_VISIBILITY_MODES).nullable(),
    q: z.string().trim().max(WORLD_LIMITS.queryMax, `A busca aceita até ${WORLD_LIMITS.queryMax} caracteres.`),
    cursor: z.coerce.number().int().nonnegative().max(100_000),
})
export type WorldFilters = z.infer<typeof worldFiltersSchema>

export const worldMatchSchema = z.object({ name: z.string().trim().max(JOURNAL_LIMITS.title) })

/** Ficha da mesa que entra no mundo: num registro novo ou, com `entry`, num que já existe. */
export const worldLinkSchema = z.strictObject({
    subject: z.strictObject({ kind: z.enum(["character", "npc"]), id: journalObjectId }),
    entry: z.strictObject({ id: journalObjectId, revision: z.int().nonnegative() }).nullable().default(null),
})
export type WorldLinkInput = z.infer<typeof worldLinkSchema>
