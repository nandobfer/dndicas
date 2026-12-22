import type { ClientSession } from "mongoose"
import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import type { StructureFailure } from "../../structure/constants"
import { structures, type StructureDoc } from "../../models/structure"

/** Uma passada do worker sobre a estruturação de uma campanha, enquanto a posse e a geração forem dela. */
export const LEASE = 60000
export class LostLease extends Error {}
/** `final`: tentar de novo sozinho não muda nada. */
export class StageError extends Error {
    constructor(
        readonly code: StructureFailure,
        readonly final = false,
    ) {
        super(code)
    }
}

export interface Job {
    doc: StructureDoc
    claim: string
    signal: AbortSignal
    settings: CampaignStructurerSettings
}
export const owned = (job: Job) => ({ _id: job.doc._id, claim: job.claim, generation: job.doc.generation, state: "running" as const })

export function alive(job: Job) {
    if (job.signal.aborted) throw new LostLease()
}
/** Grava só se a posse e a geração ainda forem desta passada. */
export async function commit(job: Job, set: Partial<StructureDoc>, { unset = [], bump = false, session }: { unset?: (keyof StructureDoc)[]; bump?: boolean; session?: ClientSession } = {}) {
    const now = Date.now()
    const saved = await structures().updateOne(
        owned(job),
        { $set: { until: now + LEASE, updatedAt: now, ...set }, ...(unset.length ? { $unset: Object.fromEntries(unset.map((key) => [key, 1])) } : {}), ...(bump ? { $inc: { revision: 1 } } : {}) },
        { session },
    )
    if (!saved.matchedCount) throw new LostLease()
}
