import type { ClientSession } from "mongoose"
import { CampaignPlans, type CampaignPlanDoc } from "../../models/plan"
import { structures } from "../../models/structure"

/**
 * Regras da casa da campanha (DND-130): um texto só, lido e escrito pelas três preparações. Fica no plano, fora das versões; quem
 * escreveu as suas na estruturação antes disso continua com elas.
 */
export async function houseRulesOf(campaignId: string, session?: ClientSession): Promise<string> {
    const plan = await CampaignPlans.findOne({ campaignId }).select({ houseRules: 1 }).session(session ?? null).lean<Pick<CampaignPlanDoc, "houseRules">>()
    if (typeof plan?.houseRules === "string") return plan.houseRules
    return (await structures().findOne({ _id: campaignId }, { projection: { "config.houseRules": 1 }, session }))?.config?.houseRules ?? ""
}

/** Sem plano ainda, valem as que a estruturação guardou. */
export const setHouseRules = (campaignId: string, houseRules: string, session?: ClientSession) => CampaignPlans.updateOne({ campaignId }, { $set: { houseRules } }, { session })
