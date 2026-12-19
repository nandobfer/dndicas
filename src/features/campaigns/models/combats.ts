import { Schema, model, models, type Model } from "mongoose"
import type { Fight } from "../combat/schema"
type RecordFight = { campaignId: string; fight: Fight; updatedBy: string }
const fights = new Schema<RecordFight>(
    { campaignId: { type: String, unique: true }, fight: Schema.Types.Mixed, updatedBy: String },
    { timestamps: true, collection: "campaign_combats" },
)
const ops = new Schema(
    { campaignId: String, operation: String, signature: String, actor: String, realUserId: String, memberId: String, revision: Number },
    { timestamps: true, collection: "campaign_combat_operations" },
)
ops.index({ campaignId: 1, operation: 1 }, { unique: true })
export const Combats = (models.CampaignCombat as Model<RecordFight>) || model("CampaignCombat", fights)
export const CombatOps =
    (models.CampaignCombatOperation as Model<import("mongoose").InferSchemaType<typeof ops>>) || model("CampaignCombatOperation", ops)
