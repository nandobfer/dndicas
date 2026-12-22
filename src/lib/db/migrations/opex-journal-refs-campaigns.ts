import type { Types } from "mongoose"
import { OpexMessage, OpexSession } from "@/lib/db/models/Opex"

/**
 * As conversas da antiga aba "Consultar" do diário (DND-102) passam a ser conversas comuns do Agente Opex: as fontes das
 * respostas ganham a campanha, para a redação valer fora dela e os links abrirem o diário certo. Idempotente.
 */
export async function opexJournalRefsCampaigns(): Promise<void> {
    const pending = { journalRefs: { $ne: null }, "journalRefs.campaigns": { $exists: false } }
    const sessions = await OpexSession.find({ campaignId: { $ne: null } }).select({ campaignId: 1 }).lean<{ _id: Types.ObjectId; campaignId: string }[]>()
    for (const { _id, campaignId } of sessions) {
        await OpexMessage.updateMany({ sessionId: _id, ...pending }, { $set: { "journalRefs.campaigns": [campaignId], campaignId } })
        await OpexSession.updateOne({ _id, ...pending }, { $set: { "journalRefs.campaigns": [campaignId] } })
    }
}
