import { isValidObjectId, Types } from "mongoose"
import { logger } from "@/lib/logger"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { CampaignPlans, CampaignPlanVersions } from "@/features/campaigns/models/plan"

/**
 * Entradas do diário sem publicação manual (DND-153). Roda a cada boot e só toca onde falta, sem mudar a data de edição:
 * - nunca publicada e marcada para jogadores: vira "Só mestre", porque ninguém a lia. A revisão sobe, e um editor aberto antes do
 *   deploy recebe conflito em vez de expor o texto;
 * - `happened`: verdadeiro no que o plano já contava como acontecido (a publicada que é capítulo, acontecimento, tem cronologia ou
 *   está ligada ao plano atual ou a uma versão dele).
 * A publicada com alterações pendentes fica como está: os jogadores leem o texto anterior até o mestre salvar.
 */
export async function journalLiveEntries(): Promise<{ hidden: number; happened: number }> {
    const hidden = await JournalEntries.updateMany(
        { publication: null, "visibility.mode": { $ne: "master" } },
        { $set: { visibility: { mode: "master", memberIds: [] }, dirty: false }, $inc: { revision: 1 } },
        { timestamps: false },
    )
    const missing = { happened: { $exists: false } }
    let happened = 0
    if (await JournalEntries.exists(missing)) {
        const linked = [...new Set([...(await CampaignPlans.distinct("nodes.entryId")), ...(await CampaignPlanVersions.distinct("content.nodes.entryId"))].map(String))].filter((id) => isValidObjectId(id)).map((id) => new Types.ObjectId(id))
        const facts = await JournalEntries.updateMany(
            { ...missing, publication: { $ne: null }, $or: [{ "publication.kind": { $in: ["chapter", "event"] } }, { "publication.timeline": { $ne: null } }, { _id: { $in: linked } }] },
            { $set: { happened: true } },
            { timestamps: false },
        )
        await JournalEntries.updateMany(missing, { $set: { happened: false } }, { timestamps: false })
        happened = facts.modifiedCount
    }
    if (hidden.modifiedCount || happened) logger.info({ hidden: hidden.modifiedCount, happened }, "Entradas do diário migradas para valer sem publicação")
    return { hidden: hidden.modifiedCount, happened }
}
