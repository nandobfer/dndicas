import type { ClientSession } from "mongoose"
import { expectedPartySchema, type ExpectedParty } from "../adventures/schema"
import type { PlanPacing } from "../chapters/types"
import type { CampaignFormat } from "../format/constants"
import { campaignDefaultsSchema, campaignFormatSchema, EMPTY_DEFAULTS, type CampaignDefaults } from "../format/schema"
import { effectivePacing, plannedParty, type PlannedParty } from "../format/view"
import type { PlayTime } from "../format/budget"
import { CampaignModel } from "../models"
import { CampaignPlans } from "../models/plan"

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

/** O formato gravado (DND-182). Nulo: uma aventura guardada antes da DND-179 não diz o seu, e nada é presumido. */
export const knownFormat = (row: { kind?: string | null; format?: unknown }): CampaignFormat | null => (row.kind === "adventure" ? (campaignFormatSchema.safeParse(row.format).data ?? null) : planningOf(row).format)

export const loadPlanning = async (campaignId: string, session?: ClientSession): Promise<Planning> => planningOf(await CampaignModel.findById(campaignId).select("format defaults").session(session ?? null).lean())

/** O ritmo que o mestre escolheu ou, sem ele, a duração prevista na campanha. */
export async function pacingOf(campaignId: string, saved: PlanPacing | null | undefined): Promise<{ pacing: PlanPacing | null; planned: number | null }> {
    const { minutes } = planningOf(await CampaignModel.findById(campaignId).select("defaults").lean()).defaults
    return { pacing: effectivePacing(saved, minutes), planned: minutes }
}

/**
 * O tempo que o mestre confirmou ao estruturar a one-shot (DND-169) passa a ser o previsto. A duração já escolhida no plano acompanha:
 * ela venceria a prevista nos capítulos. Devolve se algo mudou.
 */
export async function savePlayTime(campaignId: string, { sessions, minutes }: PlayTime, session?: ClientSession): Promise<boolean> {
    const row = await CampaignModel.findById(campaignId).select("format defaults").session(session ?? null).lean()
    const { defaults } = planningOf(row)
    const moved = defaults.sessions !== sessions || defaults.minutes !== minutes
    // Só os dois campos: outra janela pode estar mudando o grupo.
    if (moved) await CampaignModel.updateOne({ _id: campaignId }, { $set: row?.defaults ? { "defaults.sessions": sessions, "defaults.minutes": minutes } : { defaults: { ...defaults, sessions, minutes } } }, { session })
    const plan = await CampaignPlans.updateOne({ campaignId, "pacing.pace": { $exists: true }, "pacing.minutes": { $ne: minutes } }, { $set: { "pacing.minutes": minutes } }, { session })
    return moved || plan.modifiedCount > 0
}

/** O grupo que o mestre informou e o que a campanha prevê, que vale enquanto não houver o primeiro. */
export async function groupOf(campaignId: string): Promise<{ expected: ExpectedParty | null; planned: PlannedParty | null }> {
    const row = await CampaignModel.findById(campaignId).select("expectedParty defaults").lean()
    return { expected: expectedPartySchema.safeParse(row?.expectedParty).data ?? null, planned: plannedParty(planningOf(row).defaults) }
}
