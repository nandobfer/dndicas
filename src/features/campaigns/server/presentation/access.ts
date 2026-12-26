import mongoose, { type ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { CampaignModel } from "../../models"
import type { PresentationDoc } from "../../models/presentation"
import type { PresentationDraft } from "../../presentation/schema"
import type { PresentationForecast } from "../../presentation/types"
import { requireCampaignOwner } from "../access"
import { requirePlayable } from "../adventures/playable"
import { planningOf } from "../defaults"
import { hold } from "../hold"
import type { Master } from "../materials/access"

export const presentationConflict = () => new DomainError(409, "A apresentação mudou em outra janela. Seu texto continua aqui: confira a versão atual antes de salvar.", "REVISION_CONFLICT")
export const freshPresentation = (campaignId: string, userId: string, draft: PresentationDraft): PresentationDoc => ({ _id: campaignId, createdBy: userId, revision: 1, draft, published: null, suggestion: null, job: null, failure: null, updatedAt: Date.now() })

/** Muda com a campanha segura: arquivar ou trocar o previsto ao mesmo tempo espera, ou refaz esta transação. */
export const withCampaign = <T>({ campaignId, userId }: Pick<Master, "campaignId" | "userId">, fn: (campaign: Awaited<ReturnType<typeof requireCampaignOwner>>, session: ClientSession) => Promise<T>) =>
    mongoose.connection.transaction(async (session) => {
        const campaign = await requireCampaignOwner(campaignId, userId, session)
        requirePlayable(campaign)
        await hold(CampaignModel, { _id: campaign._id }, session)
        return fn(campaign, session)
    })
/** Outra janela criou primeiro: a dela vale. */
export const raced = (error: { code?: number }): never => {
    throw error.code === 11000 ? presentationConflict() : error
}

export function forecastOf(campaign: Parameters<typeof planningOf>[0]): PresentationForecast {
    const { format, defaults } = planningOf(campaign)
    return { format, sessions: defaults.sessions, minutes: defaults.minutes, level: defaults.level, players: defaults.players }
}
