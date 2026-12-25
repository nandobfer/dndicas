import { wallReviews } from "../../models/wall-review"

/** Revisão cuja posse venceu: o processo caiu. Vira falha, e só o mestre pede outra. */
export async function expireWallReviews(sceneId?: string): Promise<number> {
    const { modifiedCount } = await wallReviews().updateMany({ ...(sceneId ? { _id: sceneId } : {}), "job.until": { $lte: Date.now() } }, [
        { $set: { failure: { $cond: ["$job.sent", "interrupted", "lost"] }, job: null, updatedAt: Date.now() } },
    ])
    return modifiedCount
}
