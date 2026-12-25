import mongoose from "mongoose"

/** Desfecho já contado na telemetria (DND-108). Só identificadores do pedido: nenhuma pessoa, texto ou resultado. */
export type CountedOutcomeDoc = { _id: string; at: Date }

export const countedOutcomes = () => mongoose.connection.collection<CountedOutcomeDoc>("campaign_counted_outcomes")

/** Um pedido só chega de novo enquanto a página dele estiver aberta. */
const KEEP_SECONDS = 7 * 86_400
export async function countedOutcomeIndexes() {
    await countedOutcomes().createIndex({ at: 1 }, { expireAfterSeconds: KEEP_SECONDS })
}
