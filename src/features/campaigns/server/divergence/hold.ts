import type { ClientSession } from "mongoose"
import { CampaignModel } from "../../models"

/**
 * O que decide se uma divergência vale (decisões do mestre e leituras da IA) pode nem ter documento ainda. Por isso quem o grava e quem
 * aplica ajustes com base nele disputam o documento da campanha: um dos dois recomeça e lê o que o outro deixou. A campanha fica idêntica.
 */
export async function holdDivergences(campaignId: string, session: ClientSession) {
    for (const change of [{ $set: { holding: 1 } }, { $unset: { holding: 1 } }]) await CampaignModel.updateOne({ _id: campaignId }, change, { session, timestamps: false, strict: false })
}
