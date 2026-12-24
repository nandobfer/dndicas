import type { ClientSession } from "mongoose"
import { COPY_LIMITS as L, type CopyFailure } from "../../adventures/constants"
import { copies, type CopyDoc } from "../../models/adventures"
import { LostLease } from "../structure/job"

/** Uma passada sobre uma cópia, enquanto a posse for dela. */
export interface CopyJob {
    copy: CopyDoc
    signal: AbortSignal
}
export class CopyError extends Error {
    constructor(
        readonly code: CopyFailure,
        readonly detail?: string,
    ) {
        super(code)
    }
}

const owned = (copy: CopyDoc) => ({ _id: copy._id, claim: copy.claim!, state: "running" as const })
export function alive({ signal }: CopyJob) {
    if (signal.aborted) throw new LostLease()
}
/** Grava só se a posse ainda for desta passada: parar a cópia a derruba. */
export async function commit(job: CopyJob, set: Partial<CopyDoc>, session?: ClientSession) {
    alive(job)
    const now = Date.now()
    const saved = await copies().updateOne(owned(job.copy), { $set: { until: now + L.leaseMs, updatedAt: now, ...set }, $inc: { revision: 1 } }, { session })
    if (!saved.matchedCount) throw new LostLease()
    if (!session) Object.assign(job.copy, set)
}
