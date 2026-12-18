import { CampaignModel, MemberModel } from "@/features/campaigns/models"

/** Garante a unicidade mesmo quando os modelos são carregados antes da conexão. */
export async function ensureCampaignIndexes(): Promise<void> {
    await Promise.all([CampaignModel.createIndexes(), MemberModel.createIndexes()])
}
