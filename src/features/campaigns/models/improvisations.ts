import mongoose from "mongoose"
import type { ImprovisationKind, ImprovisationStatus } from "../improvisation/constants"
import type { ImprovisationContent, ImprovisationPlace } from "../improvisation/schema"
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
    result: ImprovisationResult | null
    revision: number
    createdBy: string
    createdAt: number
    updatedAt: number
}
export const improvisations = () => mongoose.connection.collection<ImprovisationDoc>("campaign_improvisations")

export async function improvisationIndexes() {
    await Promise.all([improvisations().createIndex({ campaignId: 1, status: 1, updatedAt: -1 }), improvisations().createIndex({ campaignId: 1, "place.sceneId": 1 })])
}
