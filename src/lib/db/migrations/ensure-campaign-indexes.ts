import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { Characters, HpPreviews, Npcs } from "@/features/campaigns/models/preparation"

/** Garante a unicidade mesmo quando os modelos são carregados antes da conexão. */
export async function ensureCampaignIndexes(): Promise<void> {
    await Promise.all([
        CampaignModel.createIndexes(),
        MemberModel.createIndexes(),
        Characters.createIndexes(),
        Npcs.createIndexes(),
        HpPreviews.createIndexes(),
    ])
}
