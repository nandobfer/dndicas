import mongoose from "mongoose"
import type { ImprovisationKind, ImprovisationStatus } from "../improvisation/constants"
import type { ImprovisationContent, ImprovisationPlace } from "../improvisation/schema"
import type { TimeBasis } from "../improvisation/time"
import type { ImprovisationResult } from "../improvisation/types"

/** Improvisos da partida (DND-144). Só do mestre: nenhum caminho do jogador lê esta coleção. */
export type ImprovisationDoc = {
    _id: string
    campaignId: string
    kind: ImprovisationKind
    status: ImprovisationStatus
    /** Onde o grupo estava quando ele foi pedido. */
    place: ImprovisationPlace | null
    /** Partida em andamento naquele momento. */
    playId: string | null
    content: ImprovisationContent
    /** Só nas opções de um pedido de tempo (DND-176): de que situação elas partiram. */
    time?: TimeBasis
    result: ImprovisationResult | null
    revision: number
    createdBy: string
    createdAt: number
    updatedAt: number
}
export const improvisations = () => mongoose.connection.collection<ImprovisationDoc>("campaign_improvisations")

export async function improvisationIndexes() {
    await Promise.all([
        improvisations().createIndex({ campaignId: 1, status: 1, updatedAt: -1 }),
        improvisations().createIndex({ campaignId: 1, "place.sceneId": 1 }),
        // Dois envios do mesmo pedido, até ao mesmo tempo, criam um conjunto só.
        improvisations().createIndex({ campaignId: 1, "time.requestId": 1, "time.option": 1 }, { unique: true, partialFilterExpression: { "time.requestId": { $exists: true } }, name: "one_option_per_request" }),
    ])
}
