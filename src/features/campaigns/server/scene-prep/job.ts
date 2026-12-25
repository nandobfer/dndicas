import type { ClientSession } from "mongoose"
import { scenePreps, type ScenePrepDoc } from "../../models/scene-prep"
import { LEASE, LostLease } from "../structure/job"

/** Uma passada do worker sobre a preparação de um lugar, enquanto a posse for dela. */
export interface PlaceJob {
    doc: ScenePrepDoc
    claim: string
    signal: AbortSignal
    /** Ambientação enviada por esta passada. Se não for promovida, é descartada no fim dela. */
    staged?: string
}
export const owned = (job: PlaceJob) => ({ _id: job.doc._id, claim: job.claim })
/** O mestre escolheu outra coisa ou parou: a posse sai junto, e o que esta passada fizer não vale mais. */
export async function requireLease(job: PlaceJob) {
    if (job.signal.aborted || !(await scenePreps().findOne(owned(job), { projection: { _id: 1 } }))) throw new LostLease()
}
/** Grava só se a posse ainda for desta passada. `set` aceita caminhos (`image.state`). */
export async function commit(job: PlaceJob, set: Record<string, unknown>, { unset = [], bump = false, session }: { unset?: string[]; bump?: boolean; session?: ClientSession } = {}) {
    const now = Date.now()
    // A fila só muda quando a tarefa termina.
    const gone = "tasks" in set ? [...unset, "metered"] : unset
    const saved = await scenePreps().updateOne(
        owned(job),
        {
            $set: { until: now + LEASE, updatedAt: now, ...set },
            ...(gone.length ? { $unset: Object.fromEntries(gone.map((key) => [key, 1])) } : {}),
            ...(bump ? { $inc: { revision: 1 } } : {}),
        },
        { session },
    )
    if (!saved.matchedCount) throw new LostLease()
}
