import mongoose from "mongoose"
import type { DraftFailure } from "../encounters/constants"

/** Preparação das saídas de um encontro com IA (DND-177). O `_id` é o do bloco. Fica fora de `campaign_encounters` para não disputar gravação com a luta. */
export type EncounterRunDoc = {
    _id: string
    campaignId: string
    createdBy: string
    job: {
        operation: string
        /** Marcado antes de enviar. A chamada nunca é repetida sozinha. */
        sent?: boolean
        until: number
    } | null
    /** Pedidos já aceitos: repetir qualquer um deles não paga outra chamada. */
    operations: string[]
    failure: DraftFailure | null
    updatedAt: number
}
export const encounterRuns = () => mongoose.connection.collection<EncounterRunDoc>("campaign_encounter_runs")

export async function encounterRunIndexes() {
    await Promise.all([encounterRuns().createIndex({ campaignId: 1 }), encounterRuns().createIndex({ "job.until": 1 }, { sparse: true })])
}
