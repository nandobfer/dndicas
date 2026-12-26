import { expectedPartySchema, type ExpectedParty } from "../adventures/schema"
import type { PlanPacing } from "../chapters/types"
import type { CampaignFormat } from "../format/constants"
import { campaignDefaultsSchema, campaignFormatSchema, EMPTY_DEFAULTS, type CampaignDefaults } from "../format/schema"
import { effectivePacing, plannedParty, type PlannedParty } from "../format/view"
import { CampaignModel } from "../models"

/** O previsto na campanha (DND-167), aplicado só na leitura: nada daqui grava no plano nem no grupo previsto. */

export interface Planning {
    format: CampaignFormat
    defaults: CampaignDefaults
}
/** Sem os campos, é uma campanha de antes: convencional e sem nada previsto. */
export const planningOf = (row: { format?: unknown; defaults?: unknown } | null | undefined): Planning => ({
    format: campaignFormatSchema.safeParse(row?.format).data ?? "campaign",
    defaults: campaignDefaultsSchema.safeParse(row?.defaults).data ?? { ...EMPTY_DEFAULTS },
})

/** O ritmo que o mestre escolheu ou, sem ele, a duração prevista na campanha. */
export async function pacingOf(campaignId: string, saved: PlanPacing | null | undefined): Promise<{ pacing: PlanPacing | null; planned: number | null }> {
    const { minutes } = planningOf(await CampaignModel.findById(campaignId).select("defaults").lean()).defaults
    return { pacing: effectivePacing(saved, minutes), planned: minutes }
}

/** O grupo que o mestre informou e o que a campanha prevê, que vale enquanto não houver o primeiro. */
export async function groupOf(campaignId: string): Promise<{ expected: ExpectedParty | null; planned: PlannedParty | null }> {
    const row = await CampaignModel.findById(campaignId).select("expectedParty defaults").lean()
    return { expected: expectedPartySchema.safeParse(row?.expectedParty).data ?? null, planned: plannedParty(planningOf(row).defaults) }
}
