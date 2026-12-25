import mongoose from "mongoose"
import type { WallGroup, WallReviewFailure } from "../barriers/review"

/** Revisão das paredes de uma cena por IA (DND-162). O `_id` é o da cena. É do mestre: nada daqui chega aos jogadores. */
export type WallReviewDoc = {
    _id: string
    campaignId: string
    createdBy: string
    /** `signature`: a geometria, a planta e o roteiro de quando o mestre pediu. */
    job: { operation: string; signature: string; /** Marcado antes de enviar. A chamada nunca é repetida sozinha. */ sent?: boolean; until: number } | null
    /** Todas as revisões aceitas nesta cena: repetir um pedido, mesmo antigo, não paga outra chamada. */
    operations: string[]
    proposal: { id: string; signature: string; groups: WallGroup[]; createdAt: number } | null
    failure: WallReviewFailure | null
    createdAt: number
    updatedAt: number
}
export const wallReviews = () => mongoose.connection.collection<WallReviewDoc>("campaign_wall_reviews")

export async function wallReviewIndexes() {
    await Promise.all([wallReviews().createIndex({ campaignId: 1 }), wallReviews().createIndex({ "job.until": 1 }, { sparse: true })])
}
