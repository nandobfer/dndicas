import mongoose from "mongoose"
import type { EncounterPlan, Outcome, Run, Started } from "../encounters/types"

/**
 * Plano do encontro (DND-137), só do mestre: um documento por bloco de encontro do roteiro, criado na primeira mudança. O texto do
 * encontro continua no bloco e as criaturas no Elenco; aqui ficam posições, reforços, áreas e o que já foi para a mesa.
 */
export type EncounterDoc = EncounterPlan & {
    /** O próprio bloco do roteiro. */
    _id: string
    campaignId: string
    sessionId: string
    revision: number
    started: Started | null
    outcome: Outcome | null
    /** Pedidos já atendidos, do mais antigo ao mais novo. */
    runs: Run[]
    updatedAt: number
}
export const encounters = () => mongoose.connection.collection<EncounterDoc>("campaign_encounters")

export async function encounterIndexes() {
    await encounters().createIndex({ campaignId: 1, sessionId: 1 })
}
