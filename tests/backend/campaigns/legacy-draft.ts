import { CampaignModel } from "@/features/campaigns/models"

/** Roda `fn` com a cena fora da mesa e a devolve depois: é como surge um rascunho antigo, de antes de a cena na mesa recusar um novo (DND-159). */
export async function offTable<T>(campaignId: string, fn: () => Promise<T>): Promise<T> {
    const { table } = await CampaignModel.findById(campaignId).orFail().lean()
    await CampaignModel.updateOne({ _id: campaignId }, { $unset: { table: 1 } })
    try {
        return await fn()
    } finally {
        await CampaignModel.updateOne({ _id: campaignId }, { $set: { table } })
    }
}
