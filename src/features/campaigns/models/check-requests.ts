import { Schema, model, models, type Model } from "mongoose"
import type { CheckRequestKind, CheckStatus, Part } from "../checks/schema"
import type { DiceRollMode } from "@/features/dice-roller/types"
import type { Visibility } from "../dice/schema"

export type CheckTarget = { operation: string; memberId: string; characterId: string; name: string; status: CheckStatus; closedAt?: Date; dismissedAt?: Date }
export type RecordCheck = {
    campaignId: string
    operation: string
    signature: string
    actor: string
    realUserId: string
    kind: CheckRequestKind
    /** Só no pedido de iniciativa: o encontro em que a resposta vale. */
    encounter?: string
    choice: string
    mode: DiceRollMode
    modifierParts: Part[]
    visibility: Visibility
    reason?: string
    dc?: number
    showDc: boolean
    revision: number
    targets: CheckTarget[]
    createdAt: Date
}
const target = new Schema<CheckTarget>(
    { operation: String, memberId: String, characterId: String, name: String, status: String, closedAt: Date, dismissedAt: Date },
    { _id: false },
)
const schema = new Schema<RecordCheck>(
    {
        campaignId: String,
        operation: String,
        signature: String,
        actor: String,
        realUserId: String,
        kind: String,
        encounter: String,
        choice: String,
        mode: String,
        modifierParts: Schema.Types.Mixed,
        visibility: String,
        reason: String,
        dc: Number,
        showDc: Boolean,
        revision: Number,
        targets: [target],
        createdAt: Date,
    },
    { collection: "campaign_check_requests" },
)
schema.index({ campaignId: 1, operation: 1 }, { unique: true })
schema.index({ campaignId: 1, createdAt: -1 })
schema.index({ campaignId: 1, "targets.memberId": 1, "targets.status": 1 })
export const CheckRequests = (models.CampaignCheckRequest as Model<RecordCheck>) || model("CampaignCheckRequest", schema)
