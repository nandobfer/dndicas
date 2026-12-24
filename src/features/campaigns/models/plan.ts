import { Schema, model, models, type Model } from "mongoose"
import type { PlanKind, PlanVersionKind } from "../plan/constants"
import type { PlanPacing } from "../chapters/types"
import type { StoredPlanContent } from "../plan/types"
import type { Joins } from "../session-prep/arrange"

/**
 * Plano da campanha (DND-126): um documento por campanha, para que mover ou reunir caminhos valha inteiro ou não valha nada. O
 * conteúdo passa sempre por `applyPlan`; NPCs, locais e acontecimentos entram só pelo `_id` da entrada do diário.
 */
export interface CampaignPlanDoc extends StoredPlanContent {
    campaignId: string
    revision: number
    originalVersion: number | null
    lastVersion: number
    /** A última gravação, para não repetir a mesma quando a resposta se perde. */
    lastOperation: string
    /** Última edição do conteúdo; salvar uma versão não conta. */
    editedAt: Date
    updatedBy: string
    /** Quanto o grupo costuma jogar (DND-129): preferência do mestre, fora das versões do plano. */
    pacing?: PlanPacing | null
    /** Regras da casa (DND-130), fora das versões. Ausente: valem as da estruturação. */
    houseRules?: string
    /** Sessões que foram unidas a outra (DND-130). Fica fora do conteúdo, mas cada versão guarda as que valiam nela. */
    joins?: Joins
    /** Sessões reconstruídas que se ligaram ao plano (DND-145): só serve para essa gravação colidir com uma edição simultânea. */
    linked?: number
}

const content = {
    nodes: { type: Schema.Types.Mixed, default: () => [] },
    paths: { type: Schema.Types.Mixed, default: () => [] },
    arcs: { type: Schema.Types.Mixed, default: () => [] },
    currentNodeId: { type: String, default: null },
    // Sem valor padrão: o plano de antes da DND-128 continua distinguível do que ficou sem história.
    story: { type: Schema.Types.Mixed },
}
const plan = new Schema<CampaignPlanDoc>(
    {
        campaignId: { type: String, required: true, unique: true },
        ...content,
        revision: { type: Number, required: true },
        originalVersion: { type: Number, default: null },
        lastVersion: { type: Number, default: 0 },
        lastOperation: { type: String, default: "" },
        editedAt: { type: Date, required: true },
        updatedBy: { type: String, required: true },
        pacing: { type: Schema.Types.Mixed },
        houseRules: { type: String },
        joins: { type: Schema.Types.Mixed },
        linked: { type: Number },
    },
    { timestamps: true, collection: "campaign_plans", minimize: false },
)

export interface CampaignPlanVersionDoc {
    campaignId: string
    version: number
    kind: PlanVersionKind
    name: string
    content: StoredPlanContent
    joins?: Joins
    counts: Partial<Record<PlanKind, number>>
    createdBy: string
    createdAt: Date
}

const version = new Schema<CampaignPlanVersionDoc>(
    {
        campaignId: { type: String, required: true },
        version: { type: Number, required: true },
        kind: { type: String, required: true },
        name: { type: String, default: "" },
        content: { type: Schema.Types.Mixed, required: true },
        joins: { type: Schema.Types.Mixed },
        counts: { type: Schema.Types.Mixed, default: {} },
        createdBy: { type: String, required: true },
        createdAt: { type: Date, required: true },
    },
    { collection: "campaign_plan_versions", minimize: false },
)
version.index({ campaignId: 1, version: -1 }, { unique: true })
version.index({ campaignId: 1, kind: 1, version: -1 })

export const CampaignPlans = (models.CampaignPlan as Model<CampaignPlanDoc>) || model<CampaignPlanDoc>("CampaignPlan", plan)
export const CampaignPlanVersions = (models.CampaignPlanVersion as Model<CampaignPlanVersionDoc>) || model<CampaignPlanVersionDoc>("CampaignPlanVersion", version)
