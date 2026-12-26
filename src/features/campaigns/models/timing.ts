import mongoose from "mongoose"

/**
 * Estimativas de duração que o mestre aplicou (DND-180). Repetir o pedido não aplica de novo, e a próxima vez que a cena for jogada diz se
 * a estimativa nova acertou mais. Não é copiada com a preparação.
 */
export type TimingRevisionDoc = {
    /** `<campanha>:<X-Operation>`. */
    _id: string
    campaignId: string
    ownerId: string
    scenes: {
        id: string
        /** Id da cena na primeira campanha em que ela existiu: a revista na aventura é jogada numa cópia. */
        identity: string
        from: number | null
        to: number
        /** A vez seguinte em que ela foi jogada já foi comparada. Só para a coleta. */
        measured?: true
    }[]
    at: number
}
export const timingRevisions = () => mongoose.connection.collection<TimingRevisionDoc>("campaign_timing_revisions")

export async function timingIndexes() {
    await timingRevisions().createIndex({ ownerId: 1, "scenes.identity": 1, at: -1 })
}
